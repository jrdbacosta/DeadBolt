/**
 * Atomic multi-asset sweep (frontend only, no contract change).
 *
 * The kill switch / expired claim instruction marks the vault swept, and `sweep_tokens` only requires a swept
 * vault. So we append one `sweep_tokens` per SPL mint to the SAME transaction, right after the SOL sweep:
 * one wallet signature, SOL + all tokens move together, or nothing moves.
 *
 * Safety: the bundle is simulated first. If any token instruction would fail (or the bundle doesn't fit),
 * we fall back to the plain SOL sweep so an emergency rescue is never blocked by a token. Remaining tokens
 * are then swept with the manual "Sweep" fallback on the vault card.
 */
import { AnchorProvider, Program } from '@coral-xyz/anchor';
import {
    ASSOCIATED_TOKEN_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    createAssociatedTokenAccountIdempotentInstruction,
    getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
    PACKET_DATA_SIZE,
    PublicKey,
    Transaction,
    TransactionMessage,
    VersionedTransaction,
    type TransactionInstruction,
} from '@solana/web3.js';
import IDL from '../idl/deadboltIDL.json';
import { configAddress } from './configAddress';
import { friendlyError } from './errors';
import { fetchVault } from './vaultDecode';
import type { DeadBoltSDK, SDKResult } from './deadbolt';

export type SweepMode = 'kill' | 'claim';

export interface SweepTxData {
    signature: string;
    /** SPL mints swept in the same transaction as the SOL. */
    bundledMints: string[];
    /** SPL mints still in the vault (need the manual "Sweep" fallback). */
    leftoverMints: string[];
    /** Why some tokens weren't bundled. */
    bundleNote?: string;
}

interface VaultAccount {
    owner: PublicKey;
    safeWallet: PublicKey;
    backupWallet: PublicKey;
}

interface MintGroup {
    mint: string;
    ixs: TransactionInstruction[];
}

/** True if a single-signer legacy transaction with these instructions fits Solana's 1232-byte packet limit. */
const fitsInOneTx = (ixs: TransactionInstruction[], payer: PublicKey) => {
    try {
        const tx = new Transaction({ feePayer: payer, recentBlockhash: PublicKey.default.toBase58() }).add(...ixs);
        return tx.serializeMessage().length + 1 + 64 <= PACKET_DATA_SIZE;
    } catch {
        return false;
    }
};

const confirmOk = async (provider: AnchorProvider, signature: string) => {
    const status = await provider.connection.getSignatureStatus(signature, { searchTransactionHistory: true });
    if (status.value?.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.value.err)}`);
    return signature;
};

const simulateOk = async (provider: AnchorProvider, ixs: TransactionInstruction[], payer: PublicKey) => {
    try {
        const conn = provider.connection;
        const { blockhash } = await conn.getLatestBlockhash('confirmed');
        const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
        const res = await conn.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
        if (res.value.err) console.warn('[DeadBolt] bundled sweep simulation failed', res.value.err, res.value.logs);
        return !res.value.err;
    } catch (e) {
        console.warn('[DeadBolt] bundled sweep simulation error', e);
        return false;
    }
};

/** One instruction group per non-zero SPL balance held in the vault's ATAs. */
const tokenGroups = async (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    program: Program<any>,
    sdk: DeadBoltSDK,
    vault: PublicKey,
    recipient: PublicKey,
    treasury: PublicKey,
    payer: PublicKey,
): Promise<MintGroup[]> => {
    const res = await sdk.getTokenHoldings(vault);
    const holdings = (res.data ?? []).filter(
        (t) => t.amountRaw !== '0' && t.tokenAccount === getAssociatedTokenAddressSync(new PublicKey(t.mint), vault, true).toBase58(),
    );
    if (!holdings.length) return [];

    const mints = holdings.map((h) => new PublicKey(h.mint));
    const atas = mints.flatMap((m) => [
        getAssociatedTokenAddressSync(m, recipient, true),
        getAssociatedTokenAddressSync(m, treasury, true),
    ]);
    const infos: unknown[] = [];
    for (let i = 0; i < atas.length; i += 100) {
        infos.push(...(await program.provider.connection.getMultipleAccountsInfo(atas.slice(i, i + 100), 'confirmed')));
    }

    const groups: MintGroup[] = [];
    for (let i = 0; i < mints.length; i++) {
        const mint = mints[i];
        const recipientAta = atas[i * 2];
        const treasuryAta = atas[i * 2 + 1];
        const ixs: TransactionInstruction[] = [];
        // Idempotent: never fails if the account appears between this check and execution.
        if (!infos[i * 2]) ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, recipientAta, recipient, mint));
        if (!infos[i * 2 + 1] && !treasuryAta.equals(recipientAta))
            ixs.push(createAssociatedTokenAccountIdempotentInstruction(payer, treasuryAta, treasury, mint));
        ixs.push(
            await program.methods
                .sweepTokens()
                .accountsPartial({
                    caller: payer,
                    config: new PublicKey(configAddress),
                    vault,
                    mint,
                    vaultTokenAccount: getAssociatedTokenAddressSync(mint, vault, true),
                    recipientOwner: recipient,
                    recipientTokenAccount: recipientAta,
                    treasuryTokenAccount: treasuryAta,
                    tokenProgram: TOKEN_PROGRAM_ID,
                    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
                })
                .instruction(),
        );
        groups.push({ mint: mint.toBase58(), ixs });
    }
    return groups;
};

/** Kill switch (owner/safe → safe wallet) or expired claim (→ backup wallet), with SPL tokens bundled atomically. */
export const atomicSweep = async (
    provider: AnchorProvider,
    sdk: DeadBoltSDK,
    mode: SweepMode,
    vaultAddress: PublicKey,
): Promise<SDKResult<SweepTxData>> => {
    const payer = provider.publicKey;
    if (!payer) return { success: false, error: 'Wallet not connected' };
    try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const program = new Program(IDL as any, provider);
        const config = new PublicKey(configAddress);
        const [vault, cfg] = await Promise.all([
            fetchVault<VaultAccount>(program, vaultAddress),
            sdk.getConfig(),
        ]);
        if (!cfg.success || !cfg.data) return { success: false, error: cfg.error ?? 'Config unavailable' };
        const treasury = cfg.data.platformTreasury;

        let recipient: PublicKey;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let builder: any;
        if (mode === 'kill') {
            if (!vault.owner.equals(payer) && !vault.safeWallet.equals(payer))
                return { success: false, error: 'Only the owner or safe wallet can trigger the kill switch' };
            recipient = vault.safeWallet;
            builder = program.methods
                .triggerKillSwitch()
                .accountsPartial({ authority: payer, config, vault: vaultAddress, safeWallet: recipient, platformTreasury: treasury });
        } else {
            recipient = vault.backupWallet;
            builder = program.methods
                .claimExpiredVault()
                .accountsPartial({ caller: payer, config, vault: vaultAddress, backupWallet: recipient, platformTreasury: treasury });
        }

        const sendSolOnly = async () =>
            confirmOk(provider, await builder.rpc({ skipPreflight: true, commitment: 'confirmed' }));

        let groups: MintGroup[] = [];
        try {
            groups = await tokenGroups(program, sdk, vaultAddress, recipient, treasury, payer);
        } catch (e) {
            console.warn('[DeadBolt] token discovery failed — sweeping SOL only', e);
        }
        const allMints = groups.map((g) => g.mint);
        if (!groups.length) return { success: true, data: { signature: await sendSolOnly(), bundledMints: [], leftoverMints: [] } };

        // Greedily pack as many mint groups as fit in one transaction.
        const mainIx: TransactionInstruction = await builder.instruction();
        const included: MintGroup[] = [];
        for (const g of groups) {
            if (fitsInOneTx([mainIx, ...included.flatMap((x) => x.ixs), ...g.ixs], payer)) included.push(g);
        }
        let note = included.length < groups.length ? 'Too many different tokens to fit in one transaction.' : undefined;

        if (included.length) {
            const ixs = [mainIx, ...included.flatMap((g) => g.ixs)];
            if (await simulateOk(provider, ixs, payer)) {
                const signature = await confirmOk(
                    provider,
                    await provider.sendAndConfirm(new Transaction().add(...ixs), [], { skipPreflight: true, commitment: 'confirmed' }),
                );
                const bundled = new Set(included.map((g) => g.mint));
                return {
                    success: true,
                    data: { signature, bundledMints: [...bundled], leftoverMints: allMints.filter((m) => !bundled.has(m)), bundleNote: note },
                };
            }
            note = 'A token could not be swept in the same transaction, so your SOL was rescued first.';
        }
        return { success: true, data: { signature: await sendSolOnly(), bundledMints: [], leftoverMints: allMints, bundleNote: note } };
    } catch (error) {
        console.error('[DeadBolt]', error);
        return { success: false, error: friendlyError(error, mode === 'kill' ? 'Kill switch failed' : 'Claim failed') };
    }
};
