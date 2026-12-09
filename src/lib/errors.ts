/**
 * Plain-English translations for DeadBolt program errors and common wallet/RPC failures.
 * Anchor custom error codes start at 6000 and follow the order of `ErrorCode` in lib.rs.
 */
const PROGRAM_ERRORS: { name: string; text: string }[] = [
    { name: 'Unauthorized', text: "This wallet isn't allowed to do that on this vault." },
    { name: 'VaultInactive', text: 'This vault is no longer active — its funds were already rescued or claimed.' },
    { name: 'VaultStillActive', text: 'This vault is still active, so this action is not available yet.' },
    {
        name: 'VaultNotExpired',
        text: "The check-in timer hasn't run out yet. The backup wallet can claim as soon as the countdown reaches zero.",
    },
    { name: 'InvalidTimeout', text: 'The check-in timeout must be between 1 minute and 10 years.' },
    {
        name: 'InvalidWallet',
        text: 'One of the wallet addresses is not allowed. Backup and safe wallets must be valid and different from the owner wallet, and withdrawals or closures can only go to the vault\'s Safe Cold Wallet.',
    },
    { name: 'InvalidPartner', text: "The referral partner address is invalid — it can't be your own wallet." },
    { name: 'InsufficientVaultBalance', text: "The vault doesn't hold enough to cover that amount." },
    { name: 'InvalidAmount', text: 'Enter an amount greater than zero (or the vault holds none of this token).' },
    { name: 'MathOverflow', text: 'That amount is too large to process.' },
    {
        name: 'InvalidFeeRecipient',
        text: 'The protocol fee wallet changed since this page loaded. Refresh and try again.',
    },
    { name: 'InvalidBps', text: 'Percentages must be between 0% and 100%.' },
    { name: 'FeeTooHigh', text: 'The annual fee exceeds the 1 SOL on-chain cap.' },
    {
        name: 'DepositCapExceeded',
        text: 'DeadBolt V1 vaults hold at most 10 SOL. Lower the amount, or split funds across another vault.',
    },
    { name: 'TokenAccountNotEmpty', text: 'This vault still holds SPL tokens. Withdraw them before closing the vault.' },
    { name: 'VaultIdRetired', text: 'This vault ID was closed before and can never be reused. Try creating the vault again.' },
    {
        name: 'FeeSlippageExceeded',
        text: 'Protocol fees changed since this page loaded. Refresh and review the updated fee receipt before creating your vault.',
    },
];

const BASE_CODE = 6000;

/** Returns a human-readable message for any error thrown while sending a DeadBolt transaction. */
export const friendlyError = (error: unknown, fallback: string): string => {
    const msg = error instanceof Error ? error.message : String(error);

    if (/User rejected|rejected the request|declined/i.test(msg)) return 'You cancelled the transaction in your wallet.';
    // Phantom's generic failure when its own pre-sign simulation fails.
    if (/Unknown action|Failed to simulate/i.test(msg))
        return 'Your wallet could not simulate this transaction — the on-chain program rejected it. Refresh and try again; if it persists, the feature may not be deployed yet.';

    // Custom program errors: {"Custom":6003}, "custom program error: 0x1773", or "Error Code: VaultNotExpired".
    const custom = msg.match(/"Custom":\s*(\d+)/) ?? msg.match(/custom program error:\s*0x([0-9a-f]+)/i);
    if (custom) {
        const code = custom[0].includes('0x') ? parseInt(custom[1], 16) : Number(custom[1]);
        const known = PROGRAM_ERRORS[code - BASE_CODE];
        if (known) return known.text;
        if (code === 1) return "Your wallet doesn't have enough SOL for this transaction (including fees).";
    }
    // Anchor 101 = InstructionFallbackNotFound: the deployed program predates this instruction.
    if (/InstructionFallbackNotFound|"Custom":\s*101\b|custom program error:\s*0x65\b/i.test(msg))
        return "This action isn't live on-chain yet — the program upgrade that adds it hasn't been deployed.";
    for (const e of PROGRAM_ERRORS) {
        if (new RegExp(`\\b${e.name}\\b`).test(msg)) return e.text;
    }

    if (/insufficient funds for rent/i.test(msg))
        return 'The receiving wallet is empty and would fall below the rent minimum — send it ~0.001 SOL first.';
    if (/insufficient (funds|lamports)|InsufficientFunds/i.test(msg))
        return "Your wallet doesn't have enough SOL for this transaction (including fees).";
    if (/blockhash not found|block height exceeded|expired/i.test(msg))
        return 'The network took too long to confirm. Nothing was charged — please try again.';
    if (/failed to fetch|network|timed out|timeout/i.test(msg)) return 'Network problem reaching Solana. Check your connection and retry.';

    return `${fallback}: ${msg}`;
};
