# DeadBolt

**Non-custodial recovery, inheritance and panic vaults on Solana, with private USD/GBP valuations powered by CoinGecko.**

DeadBolt lets you lock SOL and SPL tokens in your own on-chain vault with a dead-man's-switch timer. If your wallet is compromised, you or your safe wallet can sweep everything out with one transaction. If you stop checking in (90 days by default), your chosen beneficiary can claim the vault. Vault balances, fees and payouts are shown in live **USD or GBP**, calculated privately in your browser.

> Submission for **Long Tail: Consumer Apps with CoinGecko Data**. The hackathon additions are listed under [What was built from 1 Dec 2026](#what-was-built-from-1-dec-2026-onwards).

| | |
|---|---|
| **Network** | Solana **devnet** (Mainnet launch pending audit) |
| **Program ID** | [`ARNGGV2hi9ndYSm95cGqTcq1audRoNsgt1sstoCZuKpq`](https://solscan.io/account/ARNGGV2hi9ndYSm95cGqTcq1audRoNsgt1sstoCZuKpq?cluster=devnet) |
| **Stack** | Vite + React 19 + TypeScript, Tailwind, Solana Wallet Adapter, Anchor 0.31, Supabase Edge Functions |
| **Price data** | [CoinGecko](https://www.coingecko.com) API (Analyst tier via server proxy, public API fallback) |

---

## Security review and remediation

**Status — 27 December 2026: Devnet only; remediation and independent verification in progress.**

We thank [Pyro (@0x3b33)](https://github.com/0x3b33) of Phage Security for the independent security research, nine original findings and seven follow-up comments on the public repository. The feedback has been valuable in strengthening V1. Original severity labels below are the researcher's classifications, not a new audit rating.

### Reported findings and DeadBolt's response

The following matrix records changes verified in the **source** of the [pinned V1 security candidate](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs) at commit `c5d54b154662068cb8b55be4babd112df91f6042` ([draft PR #15](https://github.com/jrdbacosta/DeadBolt/pull/15)). It does not establish runtime correctness or identify the bytes currently deployed on Devnet. Every row still requires appropriate regression test evidence and independent review. The issue closure state on GitHub is not equivalent to security sign-off.

| Original public finding | DeadBolt's remediation in the candidate | Follow-up and evidence |
|---|---|---|
| [H-01 #4](https://github.com/jrdbacosta/DeadBolt/issues/4) — Cross-config partner-tier account modification | Partner-tier PDAs are scoped by configuration on reads and writes. The checked-in IDLs include the configuration seed and the SDK filters displayed tiers to the selected configuration. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/4#issuecomment-7535011410) · [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L855-L875) · [Regression test](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L614) · Legacy-account migration assessment pending. |
| [H-02 #5](https://github.com/jrdbacosta/DeadBolt/issues/5) — Invalid treasury address can obstruct recovery | Treasury validation requires a writable, non-executable, empty system-owned account; the update SDK supplies the matching account. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/5#issuecomment-7535011779) · [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L926-L931) · [Tests](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L437-L492). Treasury liveness and the reviewer's alternative treasury design remain under review. |
| [M-01 #6](https://github.com/jrdbacosta/DeadBolt/issues/6) — Renewal bypass and renewal-related withdrawal regressions | Renewal handling is applied across affected owner actions, with paid-period checks and available owner funding for applicable renewal operations. Exits collect affordable full periods without requiring full payment. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/6#issuecomment-7535012154) · [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L934-L1036) · [Tests](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L944-L1059). Additional boundary validation pending. |
| [M-02 #7](https://github.com/jrdbacosta/DeadBolt/issues/7) — Multi-year unpaid renewal periods | Renewal periods are calculated from elapsed time and advance the existing paid-until value rather than resetting from the current time. | [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L934-L1036) · [Regression test](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L960). |
| [M-03 #8](https://github.com/jrdbacosta/DeadBolt/issues/8) — Treasury/vault account alias conflicts | Same-account transfers are guarded, rescue calculations account for fees actually paid and vault creation checks conflicting destination accounts. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/8#issuecomment-7535012556) · [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L904-L923) · [Test](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L461). Future-address and alias boundary coverage remains a review item. |
| [M-04 #9](https://github.com/jrdbacosta/DeadBolt/issues/9) — Fee slippage at vault creation | Caller-provided maximum annual and rescue fee bounds are enforced; per-vault rates are recorded at creation. The SDK's error mapping includes fee-slippage feedback. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/9#issuecomment-7535012908) · [Creation source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L186-L193) · [Tests](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L755-L784) · [Error mapping](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/src/lib/errors.ts). |
| [M-05 #10](https://github.com/jrdbacosta/DeadBolt/issues/10) — Permissionless expiry claim and SPL sweep caller restrictions | Expired SOL claims and post-deadline SPL sweeps support permissionless initiation while retaining fixed recovery destinations. SDK ATA derivation supports off-curve destination owners. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/10#issuecomment-7535013287) · [Claim source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L447-L489) · [Sweep source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L639-L656) · [Test](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L1659). Review the remaining pre-expiry authorized-sweep policy. |
| [L-01 #11](https://github.com/jrdbacosta/DeadBolt/issues/11) — Sub-rent lamport transfers to empty accounts | Rent-aware handling is incorporated into creation and SOL transfer helpers, with actual-paid fee accounting and recovery state updates. | [Follow-up](https://github.com/jrdbacosta/DeadBolt/issues/11#issuecomment-7535013759) · [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L838-L853) · [Transfer helper](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L904-L923) · [Tests](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L1102). Dust and rent-related recovery behaviour remains under review. |
| [L-02 #12](https://github.com/jrdbacosta/DeadBolt/issues/12) — Non-canonical SPL recipient token accounts | Token sweeps require the canonical associated token account for the fixed recorded recovery recipient and mint. | [Source](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/programs/workspace/src/lib.rs#L1492-L1541) · [Regression test](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts#L1704). |

### Additional DeadBolt hardening

- [PR #15](https://github.com/jrdbacosta/DeadBolt/pull/15) adds a safe-wallet-authorized recovery instruction for classic SPL tokens left after ordinary vault closure. It requires the correct configuration, closed-vault marker and safe destination; it is not yet merged or deployed. Client integration, generated IDL verification and runtime validation remain pending.
- The candidate retains the vault account and its rent reserve after closure; the historic descriptions elsewhere in this README should not be interpreted as a guarantee that vault account rent is returned.
- The pinned [test suite](https://github.com/jrdbacosta/DeadBolt/blob/c5d54b154662068cb8b55be4babd112df91f6042/contracts/tests/workspace.ts) contains 88 declared regression tests. These are test cases in source, **not 88 passed tests**. Earlier successful compilation is not evidence of execution against the final candidate.

### Release gates

Before a mainnet launch: complete remaining remediation and SDK integration, reconcile dependencies, regenerate the IDL and reproducible program binary with the pinned toolchain, execute the full contract regression suite, resolve independent review findings and verify deployed bytecode. Upgrade-authority revocation is a separate final release gate after approval.

We will update this record as evidence becomes available. DeadBolt does not claim a completed formal security audit, independently verified release binary, mainnet readiness or program immutability. This record documents public findings and our engineering response, not an endorsement by the researcher.

## Core Security Invariants & Auditor Verification

1. **Single-Writer Destination Invariant (`lib.rs:194–195`):** `create_vault` is the only instruction in the program that writes `vault.safe_wallet` and `vault.backup_wallet`. Neither field can ever be modified or rotated afterward.
2. **Every Exit Routes Strictly to `safe_wallet` or `backup_wallet`:**
   - `owner_withdraw` (`lib.rs:289`, `858`) & `close_vault` (`lib.rs:558`, `1127–1132`) route 100% of SOL and reclaimed rent strictly to `vault.safe_wallet` (0% protocol fee).
   - `trigger_kill_switch` (`lib.rs:338`, `933`) routes 99.5% of SOL to `vault.safe_wallet` (0.5% treasury fee).
   - `claim_expired_vault` (`lib.rs:374`, `961`) routes 99.5% of SOL to `vault.backup_wallet` (0.5% treasury fee).
   - **SPL Token Locks:** `owner_withdraw_token` (`lib.rs:1019`, `1034–1035`) enforces `associated_token::mint = mint` and `associated_token::authority = safe_wallet` (`safe_wallet == vault.safe_wallet`); `sweep_tokens` (`lib.rs:1074–1075`, `1081–1082`) enforces `token::mint = mint` and constrains the recipient to `vault.swept_to` and the treasury account to `config.platform_treasury`.
3. **Three Core Mitigations:**
   - **Strict `init` + User-Chosen `vault_id` Seed (`lib.rs:772–778`):** `Vault` never uses `init_if_needed`, and is seeded with `[b"vault", owner.key().as_ref(), &vault_id.to_le_bytes()]` (a user-selected `u64` nonce, so pre-dusting one PDA never permanently blocks a user from creating vaults).
   - **Permanent Re-Init Tombstone (`lib.rs:133–136`, `1135`):** `close_vault` creates a `ClosedVault` PDA (`seeds = [b"closed", vault.key().as_ref()]`) preventing a closed vault ID from ever being re-initialized.
   - **Two Authorized Kill-Switch Signers (`lib.rs:910–915`):** `trigger_kill_switch` is strictly gated to `authority == vault.owner || authority == vault.safe_wallet` (never permissionless).
4. **Generated IDL `writable` (`mut`) Note:** In `contracts/target/idl/workspace.json`, `safe_wallet` and `backup_wallet` appear as instruction arguments only in `create_vault` (`lines 520–525`); they are `writable: true` on exit instructions that receive SOL lamports, and `owner_withdraw_token.safe_wallet` is not writable because it is only the destination SPL account authority. Solana destinations for SOL lamports use `mut`.
5. **Known V1 Recovery Behaviour (Pre-Mainnet):** Closed-vault tombstones are checked by program ownership, not by a zero-lamport test. `close_vault` can only close empty SPL token accounts supplied by the caller; because Solana programs cannot enumerate all token accounts owned by a vault, any omitted non-empty token account remains recoverable through `recover_closed_vault_tokens`, which requires the configured safe wallet to sign and transfers the full token balance to its canonical associated token account without a rescue fee. This instruction must be present in the final reviewed V1 build and covered by the Anchor/LiteSVM test suite before mainnet.

## DEMO

[Watch the DEMO on YouTube](https://youtu.be/mOXyh67-pDA)

## Screenshots

### Create Vault

| | |
|---|---|
| **1. Configure your vault & live CoinGecko fee receipt**<br>![Create Vault form with backup wallet, safe cold wallet and live GBP fee receipt](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/01-create-vault-fee-receipt.png) | **2. Check-in timeout, Fortress preview & initial deposit**<br>![Check-in timeout presets, Fortress Multi-Shard Protection (coming soon) and 5 SOL deposit with GBP value](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/02-checkin-fortress-deposit.png) |
| **3. Fee receipt in detail (5 SOL deposit)**<br>![Fee receipt showing deposit, 0.15 SOL/yr protocol fee, 0.5% rescue fee and total in SOL and GBP](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/03-fee-receipt-detail.png) | **4. 1 / 3 / 5-Year Staking Break-Even Estimator**<br>![5-year JitoSOL staking estimator with 2.31 SOL break-even deposit](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/04-staking-estimator.png) |

### My Vaults & Panic Dashboard

**5. Vault card with live GBP balance, 30-day SOL sparkline & one-click Kill Switch**

![My Vaults card: 84-day recovery countdown, 3.0009 SOL ≈ £166.28 balance, 30-day SOL sparkline, subscription status and Trigger Kill Switch button](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/05-my-vaults-sparkline.png)

### Beneficiary Valuation & Tax Receipt

| | |
|---|---|
| **6. Receipt modal after an expired-vault claim**<br>![Beneficiary Valuation & Tax Receipt modal with UTC timestamp, vault, destination, transaction signature, swept/fee/received amounts and USD/GBP totals](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/06-valuation-tax-receipt-modal.png) | **7. Clean white-page print preview**<br>![Browser print preview of the standalone white-background receipt](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/07-receipt-print-preview.png) |

**8. Saved as a 1-page PDF**

![Receipt saved as a single-page PDF with CoinGecko historical price, totals, disclaimer and Solscan link](https://github.com/jrdbacosta/DeadBolt/raw/main/docs/screenshots/08-receipt-pdf-one-page.png)

---

## Overview & Quick Setup (about 2 minutes)

**Requirements:** Node.js 20.19+ (or 22.12+), and a Solana wallet (Phantom, Solflare or Backpack) set to **Devnet**.

```bash
git clone https://github.com/jrdbacosta/DeadBolt deadbolt
cd deadbolt
cp .env.example .env        # every value is optional
npm install
npm run dev                 # http://localhost:5173
```

That's it. With an empty `.env` the app runs **keyless**:

- **Solana:** uses the public devnet RPC (`https://api.devnet.solana.com`). With Supabase configured, RPC traffic goes through the `solana-rpc` Edge Function instead, which holds a private Helius URL as the `HELIUS_RPC_URL` secret.
- **Prices:** the browser calls CoinGecko's public API (`https://api.coingecko.com/api/v3`) directly. No key is needed, but heavy use may hit public rate limits.

### Optional: use the CoinGecko Analyst API (`pro-api.coingecko.com`)

The Analyst key is **never** shipped to the browser. It lives only in a Supabase Edge Function (`supabase/functions/coingecko`):

1. Create a Supabase project and deploy the `coingecko` function from `supabase/functions/coingecko/index.ts`.
2. Add `COINGECKO_API_KEY` as a secret on that project (Dashboard → Edge Functions → Secrets).
3. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env`, then restart `npm run dev`.

The browser now asks the function for prices. The function calls `https://pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header. If the key is missing or Pro returns an error, it falls back to the public API, and if the function itself is unreachable, the browser falls back to the public API directly.

### Trying it out on devnet

1. Connect your wallet (top right). Use the in-app **faucet** button if you need devnet SOL.
2. **Create Vault:** enter the backup (and optional safe) wallet, then send the mandatory **0.0001 SOL Test Ping** to confirm each destination is a wallet you control. Enter a deposit (V1 caps each vault at **10 SOL**). Live USD/GBP values appear under the deposit, the 0.15 SOL/yr fee and the 0.5% rescue fee. Try the 1/3/5-year estimator.
3. **My Vaults:** see your vault in fiat, with a 30-day SOL sparkline and a combined SOL + SPL token **Total Protected** value.
4. **Emergency Kill Switch:** deposit some SOL and devnet USDC into a test vault, then trigger it. SOL and USDC move in one signature, and the Beneficiary Valuation & Tax Receipt opens on confirmation. Close it, then reopen it with **View Valuation & Tax Receipt** on the swept vault card.
5. To test the **90-Day Claim**, create a vault with the **1 Min (Test)** timer (devnet only), wait a minute, then claim it from the backup wallet.
6. **Withdraw / Close Vault:** the owner can withdraw or close any vault for a 0% fee. For your protection, the funds and the reclaimed storage rent always go to the vault's **Safe Cold Wallet**, never back to the owner wallet.

### Environment variables

| Variable | Where it's read | Purpose | Default if empty |
|---|---|---|---|
| `VITE_SOLANA_NETWORK` | Browser | Cluster for explorer links and test-only UI | `devnet` |
| `VITE_SOLANA_RPC_URL` | Browser | Solana RPC endpoint | `https://api.devnet.solana.com` |
| `VITE_SUPABASE_URL` | Browser | Supabase project URL (public) | Backend features off |
| `VITE_SUPABASE_ANON_KEY` | Browser | Supabase anon key (public, RLS-protected) | Backend features off |
| `COINGECKO_API_KEY` | **Server only** (Edge Function secret) | CoinGecko Analyst key | Public CoinGecko API |
| `HELIUS_RPC_URL` | **Server only** (Edge Function secret) | Private Solana RPC used by the `solana-rpc` proxy | Public devnet RPC |

Vite only exposes variables prefixed with `VITE_` to the browser. `COINGECKO_API_KEY` and `HELIUS_RPC_URL` have no prefix, so they can't end up in the bundle even if they're placed in `.env` by mistake. `.env` and `.env.local` are git-ignored; only `.env.example` is committed.

---

## What was built from 1 Dec 2026 onwards

Everything below was built for this hackathon. Features 1–7 are frontend and server-proxy work; feature 8 is the hardened V1 Anchor program. No on-chain staking exists.

### 1. CoinGecko Consumer Valuation suite
- Live **USD and GBP** values for SOL, USDC, USDT, cbBTC, wETH and JitoSOL, with 24h change and CoinGecko's own price timestamp.
- **Create Vault:** fiat equivalents under the deposit, the 0.15 SOL/yr subscription, the 0.5% emergency/recovery fee and the total due.
- **My Vaults:** each vault balance in fiat, plus a combined **Total Protected** figure per vault card that adds the live CoinGecko value of the vault's SOL **and** every priced SPL token inside it (e.g. SOL + USDC), shown in the active currency with the other in brackets.
- **Deposit Token:** the deposit dialog shows a live USD/GBP preview under the amount as you type (e.g. 50 USDC ≈ £39.20), from the same price feed.
- **Private by design:** valuations are calculated in the browser for the connected wallet only. Wallet addresses and balances are never sent to the price service or stored in any database; the proxy only receives public coin IDs.
- Prices are cached for 60 seconds on the client and on the server, and refresh only while the tab is visible.

### 2. GBP / USD toggle with locale auto-detection
- A toggle in the header switches every fiat figure on the site.
- The first visit picks **GBP** for UK browser locales (`en-GB`) or the `Europe/London` timezone, and **USD** otherwise. The user's choice is saved on their own device.

### 3. V2 Staking Preview: 1 / 3 / 5-Year Break-Even Estimator (Coming Soon)
- A simulation card in Create Vault projecting the vault's value after 1, 3 or 5 years at a fixed **6.5% JitoSOL APY** (compounded yearly) minus the annual renewal fees, next to the same vault unstaked.
- Highlights the **break-even deposit** where staking yield covers the subscription (0.15 SOL ÷ 6.5% ≈ **2.31 SOL**).
- Shows the live JitoSOL/SOL rate from CoinGecko. It holds the SOL price constant and is clearly labelled as a preview: vault funds are **not** staked today.

### 4. 30-Day Market Sparklines
- Each vault card shows a small SOL price sparkline for the last 30 days, with the % change, from CoinGecko's `market_chart` endpoint (USD series, down-sampled to ~60 points, cached for 30 minutes).

### 5. Atomic Multi-Asset Kill Switch (SOL + all SPL tokens, one signature)
- When the user triggers the **Emergency Kill Switch** or a beneficiary runs **Claim Expired Vault**, the app finds every SPL token in the vault with a balance (USDC, USDT, etc.). It appends a `sweep_tokens` instruction for each one to the **same transaction**, straight after the SOL sweep.
- The user signs **once** in Phantom or Solflare. SOL and every token move to the Safe or Backup wallet together, or nothing moves at all, so no token gets left behind by accident.
- Missing token accounts for the destination and treasury are created inside the same transaction.
- **Emergency safety first:** the whole transaction is simulated before the wallet is asked to sign. If any token would make it fail, or there are too many different tokens to fit in Solana's 1,232-byte transaction limit, the SOL is rescued on its own first. The user is told what's left, and the existing **Sweep** button on the vault card moves the remaining tokens.
- Frontend only: no change to the Anchor program. It works because `sweep_tokens` is allowed as soon as the vault is marked swept, which happens earlier in the same transaction.

### 6. Timestamped Beneficiary Valuation & Tax Receipt
- Opens automatically after an **Emergency Kill Switch** or an **expired-vault claim** confirms.
- **Multi-asset:** lists every asset swept (SOL and each SPL token), with the amount swept, the 0.5% fee, the net amount received, and its **USD and GBP value**, plus a combined total. Amounts are read from the confirmed transaction, or clearly marked as estimated if the lookup fails.
- Shows the transaction signature, the **UTC timestamp**, and the CoinGecko **spot price** for each asset, fetched fresh at execution. Tokens CoinGecko can't price are listed as "unpriced" and left out of the total.
- **Reopen any time:** every swept vault card in My Vaults has a **View Valuation & Tax Receipt** button. It rebuilds the receipt from the vault's transaction history on Solana, so it also works for a beneficiary on another device. Tokens swept later with the fallback **Sweep** button are included, each linked to its own transaction.
  - On the browser that ran the sweep, the receipt reuses the exact spot prices captured at execution (saved only in that browser).
  - Anywhere else, it uses CoinGecko's historical price closest to the transaction's block time, and the receipt says so.
- Links to the transaction on Solscan and to CoinGecko's historical SOL prices for probate and tax records.
- **Copy to clipboard** or **Print / Save as PDF**. Only the receipt prints, on white paper and on a single page, with no blank trailing pages.
- Labelled as an informational record, not tax advice. On devnet it notes that test tokens have no monetary value. Not stored by DeadBolt.

### 7. Security hardening for submission
- CoinGecko Analyst key moved behind a server proxy (never in the bundle or the repo).
- Private Helius RPC URL moved behind the `solana-rpc` Edge Function (stored as the `HELIUS_RPC_URL` secret), with automatic fallback to the public devnet RPC. `.env` files git-ignored; `.env.example` contains placeholders only.

### 8. Hardened V1 program
- **10 SOL per-vault cap**, enforced on-chain at creation and on every deposit (`DepositCapExceeded`).
- **Every exit locked to `safe_wallet` or `backup_wallet`:** `owner_withdraw`, `owner_withdraw_token` and `close_vault` can still only be started by the owner (0% fee), but they pay out **exclusively to `vault.safe_wallet`**, enforced on-chain (`InvalidWallet`). Even a fully compromised owner hot key cannot withdraw funds back to itself.
- **Close Vault (`close_vault`):** the owner can close a vault for a 0% fee; the remaining balance plus the account's storage rent go to `safe_wallet`. Closing leaves a small tombstone account so the same vault ID can never be reopened with a different safe wallet (`VaultIdRetired`). This also makes a future V1 → V2 move free.
- **Per-vault locked fees:** each vault stores its own annual fee and rescue fee at creation (`locked_annual_fee`, `locked_rescue_fee_bps`), so later config changes never affect existing vaults.
- **Mandatory destination Test Ping:** before a vault can be created, the app sends 0.0001 SOL to the safe and backup wallets in one transaction so the user can confirm they control them.
- **15% partner default:** referral partners earn 15% of the annual fee by default, paid on-chain in the same transaction. The admin can set custom partner tiers.

---

## How the CoinGecko API is used

All requests go through `supabase/functions/coingecko` (the server proxy) with base URL **`https://pro-api.coingecko.com/api/v3`** and the `x-cg-pro-api-key` header. Client code is in `src/lib/coingecko.ts`.

| Endpoint | Used for | Caching |
|---|---|---|
| `GET /simple/price?ids=solana,usd-coin,tether,coinbase-wrapped-btc,wrapped-ethereum,jito-staked-sol&vs_currencies=usd,gbp&include_24hr_change=true&include_last_updated_at=true` | Live USD/GBP vault valuations, fee equivalents, estimator inputs (SOL + JitoSOL) | 60 s (client + server) |
| `GET /coins/{id}/market_chart?vs_currency=usd&days=30` | 30-day sparklines and % change on vault cards | 30 min (client + server) |
| `GET /simple/price` (cache bypassed) | **Spot execution prices** for every asset on the Beneficiary Valuation & Tax Receipt, fetched the moment a sweep confirms | 10 s max server-side |
| `GET /coins/{id}/market_chart/range?vs_currency=usd\|gbp&from=…&to=…` | **Historical price** nearest the sweep's block time, used when a receipt is reopened on a device that didn't capture the spot price | 24 h server-side (historical prices don't change) |

- **Allow-list:** the proxy accepts only the six coin IDs above. Any other ID is rejected.
- **Resilience:** if CoinGecko is briefly unreachable, the proxy serves its last good response instead of failing.
- **Attribution:** "Price data provided by CoinGecko" links to [coingecko.com](https://www.coingecko.com) on Create Vault, My Vaults and every receipt.

---

## How Solana is used

DeadBolt's core is an Anchor program (`contracts/programs/workspace/src/lib.rs`) deployed on devnet.

- **Zero pooled risk:** each vault is its own PDA (seeds `["vault", owner, vault_id]`). Funds are never pooled with other users', so one vault can't be drained through another. SPL tokens sit in associated token accounts owned by that vault PDA.
- **Non-custodial:** the program has **no admin withdrawal instruction**. The admin can only change fees, and those are capped on-chain: the rescue fee at 5% and the annual fee at 1 SOL.
- **Fixed destinations:** the backup (beneficiary) wallet and the safe (panic) wallet are set when the vault is created, and no instruction can change them.
- **Every exit routes strictly to `safe_wallet` or `backup_wallet`:** normal withdrawals, vault closures and the Emergency Kill Switch pay out only to `safe_wallet`; the 90-Day Claim pays out only to `backup_wallet`. No instruction can send vault funds to the owner wallet or any other address, so **even a fully compromised owner hot key cannot withdraw funds back to itself**.
- **Emergency Kill Switch:** the owner **or** the safe wallet can sweep the whole vault (SOL and its SPL tokens) to the safe wallet in a **single transaction**, which Solana usually confirms in about a second.
- **90-Day Claim:** the owner checks in for free (gas only). If `last_check_in + timeout` passes, the beneficiary can claim the vault, and funds always go to the backup wallet. The timer defaults to 90 days and can be set from 1 day to 10 years (plus a 1-minute test timer on devnet).
- **Bounded exposure:** V1 caps each vault at **10 SOL** on-chain. The owner can **close a vault** (`close_vault`) for a 0% fee; its balance and storage rent go to `safe_wallet`.
- **Partner revenue share:** vaults created through a `?ref=` link pay the partner **15%** of the annual fee by default, directly on-chain.
- **Safety guarantee:** an unpaid annual renewal never blocks the kill switch, a beneficiary claim or an owner withdrawal.
- **Pricing on-chain:** 0.15 SOL/yr, with both the annual fee and the rescue fee locked per vault at creation, plus a 0.5% fee charged only when a rescue or claim actually runs. Deposits, check-ins, timer changes and withdrawals carry no DeadBolt fee.

---

## Repository layout

```
src/
  lib/coingecko.ts              CoinGecko client (proxy first, public API fallback, caching)
  lib/atomicSweep.ts            Kill switch / claim with all SPL token sweeps bundled in one transaction
  lib/valuationReceipt.ts       Multi-asset receipt builder (parses sweep txs, spot or historical prices, rebuild from chain)
  hooks/useFiat.tsx             Currency state, locale detection, live prices
  hooks/useCoinChart.ts         30-day chart data
  components/CurrencyToggle.tsx, FiatValue.tsx, Sparkline.tsx, PriceTrend.tsx,
             StakingEstimator.tsx, ValuationReceiptDialog.tsx, CoinGeckoAttribution.tsx
  lib/deadbolt.ts               Anchor SDK for the DeadBolt program
supabase/functions/coingecko/   Server proxy that holds the CoinGecko Analyst key
supabase/functions/solana-rpc/  Server proxy that holds the private Helius RPC URL
contracts/                      Anchor program + tests
```

---

## Disclaimer

DeadBolt is running on **devnet** and hasn't been audited yet. Fiat values, estimator projections and receipts are informational only and are **not** financial, tax or legal advice. Price data provided by [CoinGecko](https://www.coingecko.com).

