import { AnchorProvider, BN, EventParser, Program } from '@coral-xyz/anchor';
import {
    ASSOCIATED_TOKEN_PROGRAM_ID,
    TOKEN_PROGRAM_ID,
    createAssociatedTokenAccountInstruction,
    getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
    LAMPORTS_PER_SOL,
    PublicKey,
    SystemProgram,
    Transaction,
    type TransactionInstruction,
    TransactionMessage,
    VersionedTransaction,
} from '@solana/web3.js';
import IDL from '../idl/deadboltIDL.json';
import { configAddress, programId as PROGRAM_ID } from './configAddress';
import { friendlyError } from './errors';
import { fetchAllVaults, fetchVault } from './vaultDecode';

const METADATA_PROGRAM_ID = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');

const NOT_LIVE_MSG =
    "Changing the timer isn't live on devnet yet — the program upgrade that adds it hasn't been deployed. Nothing was sent.";

/** Well-known devnet mints that usually lack Metaplex metadata. */
const KNOWN_MINTS: Record<string, TokenMeta> = {
    '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': { name: 'USD Coin (Devnet)', symbol: 'USDC' },
    Gh9ZwEmdLJ8DscKNTkTqPbNwLNNBjuSzaG9Vp2KGtKJr: { name: 'USD Coin (Devnet)', symbol: 'USDC' },
    So11111111111111111111111111111111111111112: { name: 'Wrapped SOL', symbol: 'wSOL' },
};

/** Config PDA for a given initializer: seeds = ["config", authority]. */
export const deriveConfigPda = (authority: PublicKey): PublicKey =>
    PublicKey.findProgramAddressSync([Buffer.from('config'), authority.toBuffer()], new PublicKey(PROGRAM_ID))[0];

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

export interface ConfigData {
    admin: PublicKey;
    platformTreasury: PublicKey;
    annualFeeLamports: BN;
    partnerBps: number;
    rescueFeeBps: number;
    bump: number;
    authority: PublicKey;
    isActive: boolean;
    isPaused: boolean;
    version: number;
}

export interface VaultData {
    owner: PublicKey;
    backupWallet: PublicKey;
    safeWallet: PublicKey;
    vaultId: BN;
    partnerWallet: PublicKey | null;
    timeoutSeconds: BN;
    lastCheckIn: BN;
    paidUntil: BN;
    createdAt: BN;
    isActive: boolean;
    sweptTo: PublicKey | null;
    bump: number;
    config: PublicKey;
}

export interface VaultWithBalance {
    publicKey: PublicKey;
    account: VaultData;
    /** Lamports above the rent-exempt minimum. */
    spendableLamports: number;
}

export interface CreateVaultParams {
    vaultId?: number | string;
    backupWallet: string;
    safeWallet: string;
    partnerWallet?: string | null;
    timeoutSeconds: number;
    initialDepositSol: number;
    annualFeeLamports: number;
    rescueFeeBps: number;
}

export interface SDKResult<T> {
    success: boolean;
    data?: T;
    error?: string;
}

type TxResult = SDKResult<{ signature: string }>;

export interface TokenHolding {
    tokenAccount: string;
    mint: string;
    amountRaw: string;
    decimals: number;
    uiAmount: string;
}

export interface TokenMeta {
    name: string;
    symbol: string;
}

/** UI event types for the admin activity feed. */
export type ActivityType =
    | 'VaultCreated'
    | 'CheckedIn'
    | 'TimeoutUpdated'
    | 'Deposit'
    | 'OwnerWithdraw'
    | 'TriggerKillSwitch'
    | 'ClaimExpiredVault'
    | 'RenewalProcessed'
    | 'SweepTokens'
    | 'PartnerTierSet'
    | 'UpdateConfig'
    | 'InitializeConfig'
    | 'Failed'
    | 'Other';

/** On-chain PartnerTier PDA (["partner", partner_wallet]). */
export interface PartnerTierData {
    address: string;
    partnerWallet: string;
    customBps: number;
    isActive: boolean;
}

/** Hard on-chain cap for the rescue fee (MAX_RESCUE_FEE_BPS in lib.rs). */
export const MAX_RESCUE_FEE_BPS = 500;
/** Default partner share for new configs (DEFAULT_PARTNER_BPS in lib.rs). */
export const DEFAULT_PARTNER_BPS = 1500;

export interface ActivityEntry {
    /** Unique row key (signature + index). */
    id: string;
    signature: string;
    blockTime: number | null;
    type: ActivityType;
    signer: string | null;
    vault: string | null;
    /** Lamports (or raw token units when `mint` is set). */
    amount: number | null;
    feeLamports: number | null;
    mint: string | null;
    detail: string | null;
}

export interface ActivityPage {
    entries: ActivityEntry[];
    /** Last signature in this page — pass as `before` to load older activity. */
    cursor: string | null;
    hasMore: boolean;
}

const EVENT_TYPE: Record<string, ActivityType> = {
    VaultCreated: 'VaultCreated',
    CheckedIn: 'CheckedIn',
    TimeoutUpdated: 'TimeoutUpdated',
    Deposited: 'Deposit',
    Withdrawn: 'OwnerWithdraw',
    KillSwitchTriggered: 'TriggerKillSwitch',
    VaultClaimed: 'ClaimExpiredVault',
    RenewalProcessed: 'RenewalProcessed',
    TokensSwept: 'SweepTokens',
    PartnerTierSet: 'PartnerTierSet',
};

/** Reads an event field regardless of camelCase/snake_case decoding. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const field = (d: any, camel: string, snake = camel) => d?.[camel] ?? d?.[snake] ?? null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const keyStr = (v: any): string | null => (v ? (typeof v === 'string' ? v : v.toBase58?.() ?? null) : null);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const numOf = (v: any): number | null => {
    if (v === null || v === undefined) return null;
    const n = typeof v === 'number' ? v : Number(v.toString());
    return Number.isFinite(n) ? n : null;
};

export interface UpdateConfigParams {
    newTreasury?: string | null;
    annualFeeLamports?: number | null;
    partnerBps?: number | null;
    newAdmin?: string | null;
    /** Rescue fee in bps, 0–500 (hard 5% cap enforced on-chain). */
    rescueFeeBps?: number | null;
}

/** partner_wallet Option tag (1 = Some) and pubkey offsets. */
const PARTNER_TAG_OFFSET = 112;
const PARTNER_KEY_OFFSET = 113;
/** base58 encoding of the single byte [1]. */
const BS58_ONE = '2';

/* ------------------------------------------------------------------ */
/* SDK                                                                */
/* ------------------------------------------------------------------ */

/** On-chain timeout bounds (seconds). Mirror MIN_TIMEOUT / MAX_TIMEOUT in the program. */
export const MIN_TIMEOUT_SECONDS = 60;
export const MAX_TIMEOUT_SECONDS = 3650 * 86_400;

/** Human "0.15 SOL" / "0.5%" helpers for the activity ledger. */
const solStr = (lamports: number) => `${+(lamports / LAMPORTS_PER_SOL).toFixed(6)} SOL`;
const pctStr = (part: number, whole: number) => (whole > 0 ? `${+((part / whole) * 100).toFixed(2)}%` : '0%');

export class DeadBoltSDK {
    private readonly provider: AnchorProvider;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private readonly program: Program<any>;
    private readonly configAddress: PublicKey;

    constructor(provider: AnchorProvider) {
        this.provider = provider;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        this.program = new Program(IDL as any, provider);
        this.configAddress = new PublicKey(configAddress);
    }

    get programId() {
        return this.program.programId;
    }

    /* ----------------------------- helpers ---------------------------- */

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private safeBN(value: any, defaultValue: number | string = 0): BN {
        if (value === null || value === undefined) return new BN(defaultValue);
        if (value instanceof BN) return value;
        if (typeof value === 'number') {
            if (!Number.isFinite(value)) return new BN(defaultValue);
            return new BN(Math.floor(Math.abs(value)).toString());
        }
        if (typeof value === 'string') {
            const t = value.trim();
            if (!t) return new BN(defaultValue);
            if (/^\d+$/.test(t)) return new BN(t);
            const n = parseFloat(t);
            return Number.isFinite(n) ? new BN(Math.floor(Math.abs(n)).toString()) : new BN(defaultValue);
        }
        return new BN(defaultValue);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private safeBNToNumber(value: any, defaultValue = 0): number {
        try {
            return value?.toNumber?.() ?? defaultValue;
        } catch {
            const parsed = parseInt(value?.toString?.() ?? '', 10);
            return Number.isNaN(parsed) ? defaultValue : parsed;
        }
    }

    private getPDA(seeds: (string | PublicKey | Buffer | Uint8Array)[]): [PublicKey, number] {
        const buffers = seeds.map((s) => {
            if (typeof s === 'string') return Buffer.from(s, 'utf8');
            if (s instanceof PublicKey) return s.toBuffer();
            return Buffer.from(s);
        });
        return PublicKey.findProgramAddressSync(buffers, this.program.programId);
    }

    private bnToSeedBuffer(value: BN, bytes = 8): Buffer {
        return value.toArrayLike(Buffer, 'le', bytes);
    }

    private solToLamports(sol: number): BN {
        return this.safeBN(Math.round(sol * LAMPORTS_PER_SOL));
    }

    private toPubkey(value: string | PublicKey, label: string): PublicKey {
        try {
            return value instanceof PublicKey ? value : new PublicKey(value.trim());
        } catch {
            throw new Error(`Invalid ${label} address`);
        }
    }

    private async testConnection(): Promise<boolean> {
        try {
            const { value } = await this.provider.connection.getLatestBlockhashAndContext('confirmed');
            return !!value?.blockhash;
        } catch (e) {
            console.error('[DeadBolt] connection test failed', e);
            return false;
        }
    }

    /** Maps Anchor / wallet errors to a short, plain-English message. */
    private parseError(error: unknown, fallback: string): string {
        console.error('[DeadBolt]', error);
        return friendlyError(error, fallback);
    }

    /** Signs + sends via Anchor and waits for confirmation (preflight skipped). */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private async send(builder: any): Promise<string> {
        const sig: string = await builder.rpc({ skipPreflight: true, commitment: 'confirmed' });
        const status = await this.provider.connection.getSignatureStatus(sig, { searchTransactionHistory: true });
        if (status.value?.err) throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.value.err)}`);
        return sig;
    }

    /** Simulates instructions without signatures (no wallet popup). */
    private async simulate(ixs: TransactionInstruction[], payer: PublicKey) {
        const conn = this.provider.connection;
        const { blockhash } = await conn.getLatestBlockhash('confirmed');
        const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
        const res = await conn.simulateTransaction(new VersionedTransaction(msg), {
            sigVerify: false,
            replaceRecentBlockhash: true,
            commitment: 'confirmed',
        });
        return res.value;
    }

    private async loadVault(vault: PublicKey): Promise<VaultData> {
        return fetchVault<VaultData>(this.program, vault);
    }

    /** Partner account to pass for fee routing: vault partner or treasury fallback. */
    private partnerFor(vault: VaultData, config: ConfigData): PublicKey {
        return vault.partnerWallet ?? config.platformTreasury;
    }

    /**
     * PartnerTier PDA ["partner", config, partner]; may be empty (program uses config.partner_bps).
     */
    derivePartnerTier(partner: PublicKey, config: PublicKey = this.configAddress): PublicKey {
        return this.getPDA(['partner', config, partner])[0];
    }

    /* ----------------------------- getters ---------------------------- */

    deriveVaultAddress(owner: PublicKey, vaultId: number | string | BN): PublicKey {
        return this.getPDA(['vault', owner, this.bnToSeedBuffer(this.safeBN(vaultId), 8)])[0];
    }

    async getConfig(): Promise<SDKResult<ConfigData>> {
        try {
            const data = (await this.program.account.config.fetch(this.configAddress)) as unknown as ConfigData;
            return { success: true, data };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to load program config') };
        }
    }

    /** true = exists, false = not initialised, null = RPC error. */
    async configAccountExists(): Promise<boolean | null> {
        try {
            return !!(await this.provider.connection.getAccountInfo(this.configAddress, 'confirmed'));
        } catch {
            return null;
        }
    }

    async getVault(address: PublicKey): Promise<SDKResult<VaultData>> {
        try {
            return { success: true, data: await this.loadVault(address) };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to load vault') };
        }
    }

    /** Attaches spendable (above-rent) lamports to each vault. */
    private async withBalances(list: { publicKey: PublicKey; account: VaultData }[]): Promise<VaultWithBalance[]> {
        if (!list.length) return [];
        const out: VaultWithBalance[] = [];
        const rentCache = new Map<number, number>();
        // getMultipleAccounts caps at 100 keys per call.
        for (let start = 0; start < list.length; start += 100) {
            const chunk = list.slice(start, start + 100);
            const infos = await this.provider.connection.getMultipleAccountsInfo(chunk.map((v) => v.publicKey));
            for (let i = 0; i < chunk.length; i++) {
                const info = infos[i];
                if (!info) continue;
                const len = info.data.length;
                if (!rentCache.has(len)) rentCache.set(len, await this.provider.connection.getMinimumBalanceForRentExemption(len));
                out.push({ ...chunk[i], spendableLamports: Math.max(0, info.lamports - (rentCache.get(len) ?? 0)) });
            }
        }
        return out;
    }

    /**
     * Every Vault account on this program (program.account.vault.all()), scoped to this app's config.
     * Single getProgramAccounts call — role filtering happens client-side so no role can be missed.
     */
    async getAllVaults(): Promise<SDKResult<VaultWithBalance[]>> {
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000));
            const all = await Promise.race([fetchAllVaults<VaultData>(this.program), timeout]);
            const list = all
                .map((r) => ({ publicKey: r.publicKey, account: r.account as VaultData }))
                .filter((r) => r.account.config.equals(this.configAddress));
            return { success: true, data: await this.withBalances(list) };
        } catch (error) {
            if (error instanceof Error && error.message === 'timeout') return { success: false, error: 'Request timed out' };
            return { success: false, error: this.parseError(error, 'Failed to fetch vaults') };
        }
    }

    /**
     * Every vault where `wallet` is the owner, backup_wallet OR safe_wallet.
     * Must always match all three roles — see PROJECT.md (multi-role vault discovery).
     */
    async getVaultsForWallet(wallet: PublicKey): Promise<SDKResult<VaultWithBalance[]>> {
        const res = await this.getAllVaults();
        if (!res.success) return res;
        const data = (res.data ?? []).filter(
            ({ account: a }) => a.owner.equals(wallet) || a.backupWallet.equals(wallet) || a.safeWallet.equals(wallet),
        );
        return { success: true, data };
    }

    /**
     * Recent program activity from RPC only: getSignaturesForAddress + getParsedTransactions,
     * decoded from Anchor event logs (falls back to the logged instruction name).
     */
    async getRecentActivity(limit = 40, before?: string): Promise<SDKResult<ActivityPage>> {
        try {
            const conn = this.provider.connection;
            const sigs = await conn.getSignaturesForAddress(this.program.programId, { limit, before }, 'confirmed');
            if (!sigs.length) return { success: true, data: { entries: [], cursor: null, hasMore: false } };

            const parser = new EventParser(this.program.programId, this.program.coder);
            const entries: ActivityEntry[] = [];

            // Small batches keep public/free RPC tiers happy.
            for (let start = 0; start < sigs.length; start += 10) {
                const batch = sigs.slice(start, start + 10);
                const txs = await conn.getParsedTransactions(
                    batch.map((s) => s.signature),
                    { maxSupportedTransactionVersion: 0, commitment: 'confirmed' },
                );
                batch.forEach((s, i) => {
                    const tx = txs[i];
                    const blockTime = s.blockTime ?? tx?.blockTime ?? null;
                    const signer = tx?.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58() ?? null;
                    const base = { signature: s.signature, blockTime, signer, vault: null, amount: null, feeLamports: null, mint: null, detail: null };

                    if (s.err || tx?.meta?.err) {
                        entries.push({ ...base, id: `${s.signature}:fail`, type: 'Failed', detail: friendlyError(JSON.stringify(s.err ?? tx?.meta?.err), 'Failed') });
                        return;
                    }
                    const logs = tx?.meta?.logMessages ?? [];
                    let n = 0;
                    try {
                        for (const ev of parser.parseLogs(logs)) {
                            const type = EVENT_TYPE[ev.name];
                            if (!type) continue;
                            const d = ev.data;
                            const entry: ActivityEntry = { ...base, id: `${s.signature}:${n++}`, type, vault: keyStr(field(d, 'vault')) };
                            switch (ev.name) {
                                case 'VaultCreated': {
                                    entry.amount = numOf(field(d, 'initialDeposit', 'initial_deposit'));
                                    entry.feeLamports = numOf(field(d, 'feePaid', 'fee_paid'));
                                    const days = Math.round((numOf(field(d, 'timeoutSeconds', 'timeout_seconds')) ?? 0) / 86_400);
                                    entry.detail = [
                                        'Year 1 fee',
                                        keyStr(field(d, 'partnerWallet', 'partner_wallet')) ? 'via partner' : null,
                                        days ? `${days}d timer` : null,
                                    ]
                                        .filter(Boolean)
                                        .join(' · ');
                                    break;
                                }
                                case 'CheckedIn':
                                    entry.feeLamports = 0;
                                    entry.detail = 'timer reset · 0% fee';
                                    break;
                                case 'TimeoutUpdated': {
                                    const secs = numOf(field(d, 'newTimeoutSeconds', 'new_timeout_seconds')) ?? 0;
                                    entry.signer = keyStr(field(d, 'owner')) ?? entry.signer;
                                    entry.feeLamports = 0;
                                    entry.detail = `new timer ${secs >= 86_400 ? `${Math.round(secs / 86_400)} days` : `${Math.round(secs / 60)} min`} · 0% fee`;
                                    break;
                                }
                                case 'Deposited':
                                    entry.amount = numOf(field(d, 'amount'));
                                    entry.mint = keyStr(field(d, 'mint'));
                                    entry.feeLamports = 0;
                                    entry.detail = '0% fee';
                                    break;
                                case 'Withdrawn':
                                    entry.amount = numOf(field(d, 'amount'));
                                    entry.mint = keyStr(field(d, 'mint'));
                                    entry.feeLamports = 0;
                                    entry.detail = '0% owner withdraw fee';
                                    break;
                                case 'KillSwitchTriggered':
                                case 'VaultClaimed': {
                                    const rescued = numOf(field(d, 'amountRescued', 'amount_rescued')) ?? 0;
                                    const fee = numOf(field(d, 'fee')) ?? 0;
                                    entry.amount = rescued;
                                    entry.feeLamports = fee;
                                    // Fee is taken from the gross vault balance (rescued + fee).
                                    entry.detail = `${pctStr(fee, rescued + fee)} rescue fee of ${solStr(rescued + fee)}`;
                                    break;
                                }
                                case 'RenewalProcessed': {
                                    const fee = numOf(field(d, 'fee')) ?? 0;
                                    const partner = numOf(field(d, 'partnerShare', 'partner_share')) ?? 0;
                                    const treasury = numOf(field(d, 'treasuryShare', 'treasury_share')) ?? 0;
                                    entry.feeLamports = fee;
                                    entry.detail = `partner ${solStr(partner)} (${pctStr(partner, fee)}) · treasury ${solStr(treasury)}`;
                                    break;
                                }
                                case 'TokensSwept':
                                    entry.amount = numOf(field(d, 'amount'));
                                    entry.feeLamports = null;
                                    entry.mint = keyStr(field(d, 'mint'));
                                    entry.detail = `token fee ${numOf(field(d, 'fee')) ?? 0} raw units`;
                                    break;
                            }
                            entries.push(entry);
                        }
                    } catch (e) {
                        console.warn('[DeadBolt] event parse failed', s.signature, e);
                    }
                    if (n === 0) {
                        const ix = logs.map((l) => l.match(/Program log: Instruction: (\w+)/)?.[1]).find(Boolean);
                        const type: ActivityType =
                            ix === 'UpdateConfig'
                                ? 'UpdateConfig'
                                : ix === 'InitializeConfig'
                                  ? 'InitializeConfig'
                                  : ix === 'UpdateTimeout'
                                    ? 'TimeoutUpdated'
                                    : 'Other';
                        entries.push({ ...base, id: `${s.signature}:ix`, type, detail: ix ?? null });
                    }
                });
            }
            return {
                success: true,
                data: { entries, cursor: sigs[sigs.length - 1].signature, hasMore: sigs.length === limit },
            };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to load program activity') };
        }
    }

    /** Every vault (on this app's config) created with `partner` as partner_wallet. */
    async getPartnerVaults(partner: PublicKey): Promise<SDKResult<{ publicKey: PublicKey; account: VaultData }[]>> {
        try {
            const all = await this.program.account.vault.all([
                { memcmp: { offset: PARTNER_TAG_OFFSET, bytes: BS58_ONE } },
                { memcmp: { offset: PARTNER_KEY_OFFSET, bytes: partner.toBase58() } },
            ]);
            const data = all
                .map((r) => ({ publicKey: r.publicKey, account: r.account as unknown as VaultData }))
                .filter((r) => r.account.partnerWallet?.equals(partner) && r.account.config.equals(this.configAddress));
            return { success: true, data };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to load partner stats') };
        }
    }

    /** Classic SPL token accounts owned by `owner` (wallet or vault PDA). */
    async getTokenHoldings(owner: PublicKey): Promise<SDKResult<TokenHolding[]>> {
        try {
            const res = await this.provider.connection.getParsedTokenAccountsByOwner(
                owner,
                { programId: TOKEN_PROGRAM_ID },
                'confirmed',
            );
            const data = res.value.map(({ pubkey, account }) => {
                const info = account.data.parsed.info;
                return {
                    tokenAccount: pubkey.toBase58(),
                    mint: info.mint as string,
                    amountRaw: info.tokenAmount.amount as string,
                    decimals: info.tokenAmount.decimals as number,
                    uiAmount: (info.tokenAmount.uiAmountString as string) ?? '0',
                };
            });
            return { success: true, data };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to load tokens') };
        }
    }

    /** Reads name/symbol from Metaplex metadata accounts (best effort). */
    async getTokenMetadata(mints: string[]): Promise<Record<string, TokenMeta>> {
        const out: Record<string, TokenMeta> = {};
        const unknown = mints.filter((m) => {
            if (KNOWN_MINTS[m]) out[m] = KNOWN_MINTS[m];
            return !KNOWN_MINTS[m];
        });
        if (!unknown.length) return out;
        try {
            const pdas = unknown.map(
                (m) =>
                    PublicKey.findProgramAddressSync(
                        [Buffer.from('metadata'), METADATA_PROGRAM_ID.toBuffer(), new PublicKey(m).toBuffer()],
                        METADATA_PROGRAM_ID,
                    )[0],
            );
            const infos = await this.provider.connection.getMultipleAccountsInfo(pdas);
            infos.forEach((info, i) => {
                if (!info) return;
                try {
                    const d = Buffer.from(info.data);
                    let o = 1 + 32 + 32;
                    const readStr = () => {
                        const len = d.readUInt32LE(o);
                        o += 4;
                        if (len > 200) throw new Error('bad metadata');
                        const s = d.subarray(o, o + len).toString('utf8').replace(/\0/g, '').trim();
                        o += len;
                        return s;
                    };
                    const name = readStr();
                    const symbol = readStr();
                    if (symbol || name) out[unknown[i]] = { name, symbol };
                } catch {
                    /* unparseable metadata — fall back to mint address */
                }
            });
        } catch (e) {
            console.warn('[DeadBolt] metadata lookup failed', e);
        }
        return out;
    }

    /* -------------------------- instructions -------------------------- */

    /** First-time setup. Only the deployer can create the config PDA this app points at. */
    async initializeConfig(annualFeeSol: number, partnerBps: number): Promise<TxResult> {
        const authority = this.provider.publicKey;
        if (!authority) return { success: false, error: 'Wallet not connected' };
        if (!deriveConfigPda(authority).equals(this.configAddress))
            return { success: false, error: 'This wallet is not the deployer — its config address does not match the app' };
        if (!Number.isFinite(annualFeeSol) || annualFeeSol < 0) return { success: false, error: 'Invalid annual fee' };
        if (!Number.isInteger(partnerBps) || partnerBps < 0 || partnerBps > 10_000)
            return { success: false, error: 'Partner share must be 0–100%' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const builder = this.program.methods
                .initializeConfig(this.solToLamports(annualFeeSol), partnerBps)
                .accountsPartial({ config: this.configAddress, authority, systemProgram: SystemProgram.programId });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Config initialization failed') };
        }
    }

    /** Admin-only. Pass only the fields that change; others stay as-is on-chain. */
    async updateConfig(params: UpdateConfigParams): Promise<TxResult> {
        const admin = this.provider.publicKey;
        if (!admin) return { success: false, error: 'Wallet not connected' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const cfg = await this.getConfig();
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (!cfg.data.admin.equals(admin)) return { success: false, error: 'Connected wallet is not the config admin' };

            const newTreasury = params.newTreasury ? this.toPubkey(params.newTreasury, 'treasury') : null;
            const newAdmin = params.newAdmin ? this.toPubkey(params.newAdmin, 'admin') : null;
            const fee = params.annualFeeLamports != null ? this.safeBN(params.annualFeeLamports) : null;
            const bps = params.partnerBps != null ? params.partnerBps : null;
            if (bps != null && (!Number.isInteger(bps) || bps < 0 || bps > 10_000))
                return { success: false, error: 'Partner share must be 0–100%' };
            if (!newTreasury && !newAdmin && !fee && bps == null && params.rescueFeeBps == null) return { success: false, error: 'Nothing to update' };

            const builder = this.program.methods
                .updateConfig(newTreasury, fee, bps, newAdmin, params.rescueFeeBps ?? null)
                .accountsPartial({ config: this.configAddress, admin })
                .remainingAccounts(
                    newTreasury ? [{ pubkey: newTreasury, isWritable: true, isSigner: false }] : [],
                );
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Config update failed') };
        }
    }

    /**
     * Owner-only, zero platform fee (network gas only). Sets a new check-in timeout and
     * resets last_check_in to now, so shortening the timer never causes instant expiry.
     */
    async updateTimeout(vaultAddress: PublicKey, newTimeoutSeconds: number): Promise<TxResult> {
        const owner = this.provider.publicKey;
        if (!owner) return { success: false, error: 'Wallet not connected' };
        if (!Number.isInteger(newTimeoutSeconds) || newTimeoutSeconds < MIN_TIMEOUT_SECONDS || newTimeoutSeconds > MAX_TIMEOUT_SECONDS)
            return { success: false, error: 'The check-in timer must be between 1 minute and 10 years.' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (!vault.owner.equals(owner)) return { success: false, error: 'Only the vault owner can change the timer.' };
            if (!vault.isActive) return { success: false, error: 'This vault is no longer active.' };
            const partner = this.partnerFor(vault, cfg.data);
            const builder = this.program.methods
                .updateTimeout(new BN(newTimeoutSeconds))
                .accountsPartial({
                    owner,
                    config: vault.config,
                    vault: vaultAddress,
                    platformTreasury: cfg.data.platformTreasury,
                    partner,
                    partnerTier: this.derivePartnerTier(partner, vault.config),
                    systemProgram: SystemProgram.programId,
                });

            // Simulate first so on-chain rejections surface here in plain English
            // instead of a wallet "Failed to simulate" / "Unknown action" popup.
            const sim = await this.simulate([await builder.instruction()], owner);
            if (sim.err) {
                const detail = `${JSON.stringify(sim.err)}\n${(sim.logs ?? []).join('\n')}`;
                console.error('[DeadBolt] update_timeout simulation failed', detail);
                if (/InstructionFallbackNotFound|"Custom":101\b/.test(detail)) return { success: false, error: NOT_LIVE_MSG };
                return { success: false, error: friendlyError(detail, 'Timer update failed') };
            }
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Timer update failed') };
        }
    }

    /**
     * true = update_timeout live, false = old program, null = unknown.
     */
    async isUpdateTimeoutLive(): Promise<boolean | null> {
        try {
            const cfg = await this.getConfig();
            if (!cfg.success || !cfg.data) return null;
            // Any funded system account works as fee payer for an unsigned simulation.
            const payer = cfg.data.platformTreasury;
            const ix = await this.program.methods
                .updateTimeout(new BN(MIN_TIMEOUT_SECONDS))
                .accountsPartial({
                    owner: payer,
                    config: this.configAddress,
                    vault: this.configAddress,
                    platformTreasury: cfg.data.platformTreasury,
                    partner: cfg.data.platformTreasury,
                    partnerTier: this.derivePartnerTier(cfg.data.platformTreasury),
                    systemProgram: SystemProgram.programId,
                })
                .instruction();
            const sim = await this.simulate([ix], payer);
            const logs = (sim.logs ?? []).join('\n');
            if (/Instruction: UpdateTimeout/.test(logs)) return true;
            const text = `${JSON.stringify(sim.err ?? '')}\n${logs}`;
            if (/InstructionFallbackNotFound|"Custom":101\b/.test(text)) return false;
            // Dispatch reached account validation (e.g. discriminator mismatch) → instruction exists.
            return sim.err && typeof sim.err === 'object' && 'InstructionError' in sim.err ? true : null;
        } catch (e) {
            console.warn('[DeadBolt] update_timeout probe failed', e);
            return null;
        }
    }

    async createVault(params: CreateVaultParams): Promise<SDKResult<{ signature: string; vault: string }>> {
        const owner = this.provider.publicKey;
        if (!owner) return { success: false, error: 'Wallet not connected' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const cfg = await this.getConfig();
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };

            const backup = this.toPubkey(params.backupWallet, 'backup wallet');
            const safe = this.toPubkey(params.safeWallet, 'safe wallet');
            const partner = params.partnerWallet ? this.toPubkey(params.partnerWallet, 'partner') : null;
            if (params.timeoutSeconds < MIN_TIMEOUT_SECONDS)
                return { success: false, error: `Timeout must be at least ${MIN_TIMEOUT_SECONDS} seconds` };
            if (params.initialDepositSol < 0) return { success: false, error: 'Deposit cannot be negative' };

            const vaultId = this.safeBN(params.vaultId ?? Date.now());
            const vault = this.deriveVaultAddress(owner, vaultId);

            const builder = this.program.methods
                .createVault(
                    vaultId,
                    backup,
                    safe,
                    partner,
                    this.safeBN(params.timeoutSeconds),
                    this.solToLamports(params.initialDepositSol),
                    this.safeBN(params.annualFeeLamports),
                    params.rescueFeeBps,
                )
                .accountsPartial({
                    owner,
                    config: this.configAddress,
                    vault,
                    platformTreasury: cfg.data.platformTreasury,
                    partner: partner ?? cfg.data.platformTreasury,
                    systemProgram: SystemProgram.programId,
                    partnerTier: this.derivePartnerTier(partner ?? cfg.data.platformTreasury),
                    closedMarker: this.getPDA(['closed', vault])[0],
                });
            const signature = await this.send(builder);
            return { success: true, data: { signature, vault: vault.toBase58() } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Vault creation failed') };
        }
    }

    async deposit(vaultAddress: PublicKey, sol: number): Promise<TxResult> {
        const depositor = this.provider.publicKey;
        if (!depositor) return { success: false, error: 'Wallet not connected' };
        if (!(sol > 0)) return { success: false, error: 'Amount must be greater than 0' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            const builder = this.program.methods.deposit(this.solToLamports(sol)).accountsPartial({
                partnerTier: this.derivePartnerTier(this.partnerFor(vault, cfg.data)),
                depositor,
                config: this.configAddress,
                vault: vaultAddress,
                platformTreasury: cfg.data.platformTreasury,
                partner: this.partnerFor(vault, cfg.data),
                systemProgram: SystemProgram.programId,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Deposit failed') };
        }
    }

    async ownerWithdraw(vaultAddress: PublicKey, sol: number): Promise<TxResult> {
        const owner = this.provider.publicKey;
        if (!owner) return { success: false, error: 'Wallet not connected' };
        if (!(sol > 0)) return { success: false, error: 'Amount must be greater than 0' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (!vault.owner.equals(owner)) return { success: false, error: 'Only the vault owner can withdraw' };
            const builder = this.program.methods.ownerWithdraw(this.solToLamports(sol)).accountsPartial({ safeWallet: vault.safeWallet,
                partnerTier: this.derivePartnerTier(this.partnerFor(vault, cfg.data)),
                owner,
                config: this.configAddress,
                vault: vaultAddress,
                platformTreasury: cfg.data.platformTreasury,
                partner: this.partnerFor(vault, cfg.data),
                systemProgram: SystemProgram.programId,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Withdrawal failed') };
        }
    }

    async checkIn(vaultAddress: PublicKey): Promise<TxResult> {
        const owner = this.provider.publicKey;
        if (!owner) return { success: false, error: 'Wallet not connected' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (!vault.owner.equals(owner)) return { success: false, error: 'Only the vault owner can check in' };
            const builder = this.program.methods.checkIn().accountsPartial({
                partnerTier: this.derivePartnerTier(this.partnerFor(vault, cfg.data)),
                owner,
                config: this.configAddress,
                vault: vaultAddress,
                platformTreasury: cfg.data.platformTreasury,
                partner: this.partnerFor(vault, cfg.data),
                systemProgram: SystemProgram.programId,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Check-in failed') };
        }
    }

    async triggerKillSwitch(vaultAddress: PublicKey): Promise<TxResult> {
        const authority = this.provider.publicKey;
        if (!authority) return { success: false, error: 'Wallet not connected' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (!vault.owner.equals(authority) && !vault.safeWallet.equals(authority))
                return { success: false, error: 'Only the owner or safe wallet can trigger the kill switch' };
            const builder = this.program.methods.triggerKillSwitch().accountsPartial({
                authority,
                config: this.configAddress,
                vault: vaultAddress,
                safeWallet: vault.safeWallet,
                platformTreasury: cfg.data.platformTreasury,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Kill switch failed') };
        }
    }

    async claimExpiredVault(vaultAddress: PublicKey): Promise<TxResult> {
        const caller = this.provider.publicKey;
        if (!caller) return { success: false, error: 'Wallet not connected' };
        try {
            if (!(await this.testConnection())) return { success: false, error: 'Network unavailable' };
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            const deadline = this.safeBNToNumber(vault.lastCheckIn) + this.safeBNToNumber(vault.timeoutSeconds);
            if (Date.now() / 1000 <= deadline) return { success: false, error: 'Vault has not expired yet' };
            const builder = this.program.methods.claimExpiredVault().accountsPartial({
                caller,
                config: this.configAddress,
                vault: vaultAddress,
                backupWallet: vault.backupWallet,
                platformTreasury: cfg.data.platformTreasury,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Claim failed') };
        }
    }

    async depositToken(
        vaultAddress: PublicKey,
        mint: PublicKey,
        rawAmount: number | string,
        sourceTokenAccount?: PublicKey,
    ): Promise<TxResult> {
        const depositor = this.provider.publicKey;
        if (!depositor) return { success: false, error: 'Wallet not connected' };
        try {
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            const amount = this.safeBN(rawAmount);
            if (amount.lte(new BN(0))) return { success: false, error: 'Amount must be greater than 0' };
            const partner = this.partnerFor(vault, cfg.data);
            const builder = this.program.methods.depositToken(amount).accountsPartial({
                depositor,
                config: this.configAddress,
                vault: vaultAddress,
                mint,
                depositorTokenAccount: sourceTokenAccount ?? getAssociatedTokenAddressSync(mint, depositor),
                vaultTokenAccount: getAssociatedTokenAddressSync(mint, vaultAddress, true),
                platformTreasury: cfg.data.platformTreasury,
                partner,
                partnerTier: this.derivePartnerTier(partner),
                tokenProgram: TOKEN_PROGRAM_ID,
                associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
                systemProgram: SystemProgram.programId,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Token deposit failed') };
        }
    }

    async ownerWithdrawToken(vaultAddress: PublicKey, mint: PublicKey, rawAmount: number | string, safe: PublicKey): Promise<TxResult> {
        const owner = this.provider.publicKey;
        if (!owner) return { success: false, error: 'Wallet not connected' };
        try {
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            const amount = this.safeBN(rawAmount);
            if (amount.lte(new BN(0))) return { success: false, error: 'Amount must be greater than 0' };
            const partner = this.partnerFor(vault, cfg.data);
            const builder = this.program.methods.ownerWithdrawToken(amount).accountsPartial({
                owner,
                config: this.configAddress,
                vault: vaultAddress,
                mint,
                vaultTokenAccount: getAssociatedTokenAddressSync(mint, vaultAddress, true),
                safeWallet: safe, safeTokenAccount: getAssociatedTokenAddressSync(mint, safe, true),
                platformTreasury: cfg.data.platformTreasury,
                partner,
                partnerTier: this.derivePartnerTier(partner),
                tokenProgram: TOKEN_PROGRAM_ID,
                associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
                systemProgram: SystemProgram.programId,
            });
            return { success: true, data: { signature: await this.send(builder) } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Token withdrawal failed') };
        }
    }

    /** After kill switch / claim: rescues an SPL token balance to `swept_to` (99.5%) + treasury (0.5%). */
    async sweepTokens(vaultAddress: PublicKey, mint: PublicKey): Promise<TxResult> {
        const caller = this.provider.publicKey;
        if (!caller) return { success: false, error: 'Wallet not connected' };
        try {
            const [vault, cfg] = await Promise.all([this.loadVault(vaultAddress), this.getConfig()]);
            if (!cfg.success || !cfg.data) return { success: false, error: cfg.error };
            if (vault.isActive || !vault.sweptTo) return { success: false, error: 'Vault must be swept before tokens can be rescued' };

            const recipient = vault.sweptTo;
            const treasury = cfg.data.platformTreasury;
            const recipientAta = getAssociatedTokenAddressSync(mint, recipient, true);
            const treasuryAta = getAssociatedTokenAddressSync(mint, treasury, true);

            // A fresh backup / cold wallet usually has no token account yet — create any missing ATAs
            // up front (caller pays rent) so the sweep never fails on an uninitialised destination.
            const [recipientInfo, treasuryInfo] = await this.provider.connection.getMultipleAccountsInfo(
                [recipientAta, treasuryAta],
                'confirmed',
            );
            const preIxs: TransactionInstruction[] = [];
            if (!recipientInfo) preIxs.push(createAssociatedTokenAccountInstruction(caller, recipientAta, recipient, mint));
            if (!treasuryInfo && !treasuryAta.equals(recipientAta))
                preIxs.push(createAssociatedTokenAccountInstruction(caller, treasuryAta, treasury, mint));
            const ix = await this.program.methods
                .sweepTokens()
                .accountsPartial({
                    caller,
                    config: this.configAddress,
                    vault: vaultAddress,
                    mint,
                    vaultTokenAccount: getAssociatedTokenAddressSync(mint, vaultAddress, true),
                    recipientOwner: recipient,
                    recipientTokenAccount: recipientAta,
                    treasuryTokenAccount: treasuryAta,
                    tokenProgram: TOKEN_PROGRAM_ID,
                    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
                })
                .instruction();

            const tx = new Transaction().add(...preIxs, ix);
            const signature = await this.provider.sendAndConfirm(tx, [], { skipPreflight: true, commitment: 'confirmed' });
            return { success: true, data: { signature } };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Token sweep failed') };
        }
    }

    /* ---------------------------- utilities --------------------------- */

    async fetchSolBalance(account?: PublicKey): Promise<SDKResult<number>> {
        const target = account ?? this.provider.publicKey;
        if (!target) return { success: false, error: 'No account provided and wallet not connected' };
        try {
            return { success: true, data: await this.provider.connection.getBalance(target) };
        } catch (error) {
            return { success: false, error: this.parseError(error, 'Failed to fetch SOL balance') };
        }
    }
}
