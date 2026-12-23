import { useMemo, useState } from 'react';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import { AlertTriangle, Info, Loader2, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import FortressTeaser from '@/components/FortressTeaser';
import FiatValue from '@/components/FiatValue';
import V2YieldPreviewDialog from '@/components/V2YieldPreviewDialog';
import V1CapNotice from '@/components/V1CapNotice';
import DestinationPingCheck from '@/components/DestinationPingCheck';
import { MAX_VAULT_DEPOSIT_SOL, type PingResult } from '@/lib/vaultLifecycle';
import CoinGeckoAttribution from '@/components/CoinGeckoAttribution';
import { useDeadBolt } from '@/hooks/useDeadBolt';
import { useReferral } from '@/hooks/useReferral';
import { DEFAULT_TIMEOUT_DAYS, IS_TEST_CLUSTER, RECOMMENDED_DEPOSIT_SOL, SECONDS_PER_DAY, shortAddress } from '@/lib/constants';

const TEST_TIMEOUT_SECONDS = 60;

const DAY_PRESETS = [
    { label: '30 Days', days: 30 },
    { label: '90 Days', days: 90 },
    { label: '180 Days', days: 180 },
    { label: '1 Year', days: 365 },
];
import { cn } from '@/lib/utils';

const isValidKey = (v: string) => {
    try {
        new PublicKey(v.trim());
        return true;
    } catch {
        return false;
    }
};

const Field = ({ id, label, hint, error, children }: { id: string; label: string; hint: string; error?: string; children: React.ReactNode }) => (
    <div className="space-y-2">
        <Label htmlFor={id} className="text-sm font-medium">
            {label}
        </Label>
        {children}
        <p className={cn('text-xs', error ? 'text-danger' : 'text-muted-foreground')}>{error ?? hint}</p>
    </div>
);

const CreateVaultForm = ({ onCreated }: { onCreated: () => void }) => {
    const { publicKey } = useWallet();
    const { setVisible } = useWalletModal();
    const { config, walletBalance, createVault, pending } = useDeadBolt();
    const { referrer, clear } = useReferral();

    const [backup, setBackup] = useState('');
    const [safe, setSafe] = useState('');
    /** Off by default: the backup wallet doubles as the kill-switch destination. */
    const [separateSafe, setSeparateSafe] = useState(false);
    const [days, setDays] = useState(String(DEFAULT_TIMEOUT_DAYS));
    const [testMinute, setTestMinute] = useState(false);
    const [depositSol, setDepositSol] = useState(String(RECOMMENDED_DEPOSIT_SOL));
    const [touched, setTouched] = useState(false);
    /** Test-ping result, keyed to the exact destination set it verified. */
    const [ping, setPing] = useState<{ key: string; result: PingResult } | null>(null);

    const me = publicKey?.toBase58();
    const feeSol = (config?.annualFeeLamports ?? 150_000_000) / LAMPORTS_PER_SOL;
    const rescuePct = (config?.rescueFeeBps ?? 50) / 100;
    const dep = Number(depositSol) || 0;
    const total = feeSol + dep;
    const busy = pending === 'create';
    const effectiveRef = referrer && referrer !== me ? referrer : null;

    const safeDest = separateSafe ? safe.trim() : backup.trim();
    const destKey = `${backup.trim()}|${safeDest}`;
    const pingResult = ping?.key === destKey ? ping.result : null;
    const destinations = separateSafe
        ? [
              { label: 'Backup wallet', address: backup.trim() },
              { label: 'Safe wallet', address: safeDest },
          ]
        : [{ label: 'Backup + Safe wallet', address: backup.trim() }];

    const errors = useMemo(() => {
        const e: Record<string, string> = {};
        if (!isValidKey(backup)) e.backup = 'Enter a valid Solana address';
        else if (backup.trim() === me) e.backup = 'Backup wallet must differ from your connected wallet';
        if (separateSafe) {
            if (!isValidKey(safe)) e.safe = 'Enter a valid Solana address';
            else if (safe.trim() === me) e.safe = 'Safe wallet must differ from your connected wallet';
        }
        const d = Number(days);
        if (!testMinute && (!Number.isInteger(d) || d < 1 || d > 3650)) e.days = 'Between 1 and 3650 days';
        if (!Number.isFinite(dep) || dep < 0) e.deposit = 'Enter 0 or more';
        else if (dep > MAX_VAULT_DEPOSIT_SOL) e.deposit = `DeadBolt V1 vaults hold at most ${MAX_VAULT_DEPOSIT_SOL} SOL`;
        if (walletBalance > 0 && total * LAMPORTS_PER_SOL > walletBalance) e.deposit = 'Insufficient wallet balance';
        return e;
    }, [backup, safe, separateSafe, days, testMinute, dep, me, total, walletBalance]);

    const submit = async (ev: React.FormEvent) => {
        ev.preventDefault();
        setTouched(true);
        if (!publicKey) return setVisible(true);
        if (Object.keys(errors).length || !pingResult) return;
        const ok = await createVault({
            backupWallet: backup.trim(),
            // Optional safe wallet: default to the backup wallet when no separate one is set.
            safeWallet: separateSafe ? safe.trim() : backup.trim(),
            timeoutSeconds: testMinute && IS_TEST_CLUSTER ? TEST_TIMEOUT_SECONDS : Number(days) * SECONDS_PER_DAY,
            initialDepositSol: dep,
            partnerWallet: effectiveRef,
            annualFeeLamports: config?.annualFeeLamports ?? 150_000_000,
            rescueFeeBps: config?.rescueFeeBps ?? 50,
        });
        if (ok) {
            setBackup('');
            setSafe('');
            setSeparateSafe(false);
            setTouched(false);
            setPing(null);
            onCreated();
        }
    };

    const err = (k: string) => (touched ? errors[k] : undefined);
    const destinationsValid = !errors.backup && !errors.safe;

    return (
        <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[1.5fr_1fr]">
            <div className="panel space-y-6 p-5 sm:p-7">
                <div>
                    <h2 className="font-display text-2xl font-semibold tracking-tight">Configure your vault</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Each vault is an isolated on-chain account. You can create as many as you like.
                    </p>
                </div>

                <Field
                    id="backup"
                    label="Backup wallet"
                    hint={
                        separateSafe
                            ? '90-Day Claim destination if check-ins are missed — lost-key recovery or inheritance. The separate safe wallet receives normal withdrawals and Emergency Kill Switch funds.'
                            : '90-Day Claim destination if check-ins are missed. Because no separate safe wallet is enabled, this wallet also receives normal withdrawals and can trigger the Emergency Kill Switch at any time.'
                    }
                    error={err('backup')}
                >
                    <Input id="backup" value={backup} onChange={(e) => setBackup(e.target.value)} placeholder="Backup / heir wallet address" className="h-11 bg-surface-sunken font-mono text-sm" />
                </Field>

                <div className="space-y-3 rounded-lg border border-border bg-surface-sunken/60 p-4">
                    <label htmlFor="separate-safe" className="flex cursor-pointer items-start gap-3">
                        <Checkbox
                            id="separate-safe"
                            checked={separateSafe}
                            onCheckedChange={(v) => setSeparateSafe(v === true)}
                            className="mt-0.5"
                        />
                        <span>
                            <span className="block text-sm font-medium">Use a separate safe wallet for the Emergency Kill Switch (optional)</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                                For a gift, enable this and enter a separate wallet you control; put the recipient’s wallet in Backup wallet. If left off, the Backup wallet is also the safe destination and its holder can trigger the Emergency Kill Switch at any time.
                            </span>
                        </span>
                    </label>
                    {separateSafe && (
                        <Field id="safe" label="Safe cold wallet" hint="Must be different from the connected wallet signing creation. For a gift, use a separate wallet controlled by the giver; the recipient belongs in Backup wallet. Receives the Emergency Kill Switch and normal withdrawals or vault closures." error={err('safe')}>
                            <Input id="safe" value={safe} onChange={(e) => setSafe(e.target.value)} placeholder="Hardware / cold wallet address" className="h-11 bg-surface font-mono text-sm" />
                        </Field>
                    )}
                </div>

                {publicKey && (
                    <DestinationPingCheck
                        destinations={destinations}
                        ready={destinationsValid}
                        result={pingResult}
                        onResult={(result) => setPing({ key: destKey, result })}
                        error={touched && !pingResult ? 'Verify both destination wallets before creating the vault.' : undefined}
                    />
                )}

                <Field
                    id="days"
                    label="Check-in timeout"
                    hint={
                        testMinute
                            ? 'Test mode: the backup wallet can claim 1 minute after creation. Devnet only.'
                            : 'Silence period before the backup can claim.'
                    }
                    error={err('days')}
                >
                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                        <div className="relative sm:w-36 sm:shrink-0">
                            <Input
                                id="days"
                                type={testMinute ? 'text' : 'number'}
                                min={1}
                                max={3650}
                                value={testMinute ? '1' : days}
                                readOnly={testMinute}
                                onChange={(e) => setDays(e.target.value)}
                                onFocus={() => testMinute && setTestMinute(false)}
                                className="h-11 bg-surface-sunken pr-14 font-mono"
                            />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                                {testMinute ? 'min' : 'days'}
                            </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Timeout presets">
                            {DAY_PRESETS.map((p) => {
                                const active = !testMinute && Number(days) === p.days;
                                return (
                                    <button
                                        key={p.label}
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => {
                                            setTestMinute(false);
                                            setDays(String(p.days));
                                        }}
                                        className={cn(
                                            'h-9 rounded-md border px-3 text-[13px] font-medium transition-colors',
                                            active
                                                ? 'border-primary/60 bg-primary/10 text-primary'
                                                : 'border-border-strong text-muted-foreground hover:bg-accent hover:text-foreground',
                                        )}
                                    >
                                        {p.label}
                                    </button>
                                );
                            })}
                            {IS_TEST_CLUSTER && (
                                <button
                                    type="button"
                                    aria-pressed={testMinute}
                                    onClick={() => setTestMinute(true)}
                                    className={cn(
                                        'h-9 rounded-md border border-dashed px-3 font-mono text-[12px] font-medium transition-colors',
                                        testMinute
                                            ? 'border-warning/70 bg-warning/10 text-warning'
                                            : 'border-warning/40 text-warning/80 hover:bg-warning/[0.06]',
                                    )}
                                >
                                    1 Min (Test)
                                </button>
                            )}
                        </div>
                    </div>
                </Field>

                <FortressTeaser />

                <div className="grid gap-6 sm:grid-cols-2">
                    <Field
                        id="deposit"
                        label="Initial deposit"
                        hint={`Up to ${MAX_VAULT_DEPOSIT_SOL} SOL per V1 vault. Keep ≥ ${RECOMMENDED_DEPOSIT_SOL} SOL so renewals auto-debit.`}
                        error={err('deposit')}
                    >
                        <div className="relative">
                            <Input id="deposit" type="number" min={0} max={MAX_VAULT_DEPOSIT_SOL} step="0.01" value={depositSol} onChange={(e) => setDepositSol(e.target.value)} className="h-11 bg-surface-sunken pr-14 font-mono" />
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">SOL</span>
                        </div>
                        <FiatValue sol={dep} className="block font-mono text-sm text-foreground/80" />
                    </Field>
                </div>

                {dep < feeSol && (
                    <div className="flex gap-3 rounded-lg border border-warning/30 bg-warning/[0.06] p-3 text-sm">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                        <p className="text-foreground/85">
                            With less than {feeSol} SOL in the vault, next year's renewal can't be auto-debited. Recovery and
                            the Emergency Kill Switch and 90-Day Claim still work regardless.
                        </p>
                    </div>
                )}

                <V2YieldPreviewDialog depositSol={dep} feeSol={feeSol} />
            </div>

            <aside className="panel flex flex-col p-5 sm:p-7">
                <h3 className="font-display text-lg font-semibold tracking-tight">Fee receipt</h3>
                <p className="mt-1 text-xs text-muted-foreground">Exactly what you sign — nothing hidden.</p>
                <V1CapNotice className="mt-4" />
                <dl className="mt-5 space-y-3 text-sm">
                    <div className="flex items-baseline justify-between gap-3">
                        <dt>
                            Your Vault Deposit
                            <span className="block text-xs text-safe">100% yours</span>
                        </dt>
                        <dd className="text-right font-mono">
                            {dep.toFixed(3)} SOL
                            <FiatValue sol={dep} className="block text-xs text-muted-foreground" />
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                        <dt>
                            Year 1 Protocol Fee
                            <span className="block text-xs text-muted-foreground">charged now · rate locked to your vault</span>
                        </dt>
                        <dd className="text-right font-mono">
                            {feeSol.toFixed(3)} SOL
                            <FiatValue sol={feeSol} suffix="/yr" className="block text-xs text-muted-foreground" />
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                        <dt>
                            Kill Switch / 90-Day Claim Fee
                            <span className="block text-xs text-muted-foreground">only if triggered · locked for life</span>
                        </dt>
                        <dd className="text-right font-mono">
                            {rescuePct}%
                            <FiatValue sol={(dep * rescuePct) / 100} className="block text-xs text-muted-foreground" />
                        </dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3 text-muted-foreground">
                        <dt className="text-xs">Vault account rent + network fee</dt>
                        <dd className="font-mono text-xs">~0.003 SOL</dd>
                    </div>
                    <div className="flex justify-between border-t border-border pt-3 text-base font-semibold">
                        <dt>Total charged now</dt>
                        <dd className="text-right font-mono text-primary">
                            {total.toFixed(3)} SOL
                            <FiatValue sol={total} className="block text-xs font-normal text-muted-foreground" />
                        </dd>
                    </div>
                </dl>

                {publicKey && (
                    <p className="mt-3 font-mono text-xs text-muted-foreground">
                        Wallet: {(walletBalance / LAMPORTS_PER_SOL).toFixed(4)} SOL
                    </p>
                )}

                {effectiveRef && (
                    <div className="mt-5 flex items-start justify-between gap-2 rounded-lg border border-border bg-surface-sunken p-3 text-xs">
                        <div className="flex gap-2">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                            <span className="space-y-1 text-muted-foreground">
                                <span className="block">
                                    <span className="mr-1.5 inline-flex rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                                        Referred by partner
                                    </span>
                                    <span className="font-mono text-foreground">{shortAddress(effectiveRef)}</span>
                                </span>
                                <span className="block">
                                    {(config?.partnerBps ?? 1500) / 100}% of the annual fee goes to this partner on-chain.
                                </span>
                            </span>
                        </div>
                        <button type="button" onClick={clear} aria-label="Remove referral" className="text-muted-foreground hover:text-foreground">
                            <X className="h-3.5 w-3.5" />
                        </button>
                    </div>
                )}

                <ul className="mt-5 space-y-1.5 text-xs text-muted-foreground">
                    <li>· Renews yearly from the vault balance — no card, no subscription.</li>
                    <li>· Emergency Kill Switch & 90-Day Claim are never blocked by an unpaid renewal.</li>
                    <li>· 0.5% fee only when funds are rescued or claimed.</li>
                    <li>· Withdraw or close any time with 0% fee: funds and rent always go to your Safe Cold Wallet, never back to this hot wallet.</li>
                </ul>

                <p className="mt-4 text-[11px] text-muted-foreground">Fiat values are computed in your browser and never stored.</p>
                <CoinGeckoAttribution className="mt-1" />

                <button
                    type="submit"
                    disabled={busy || (!!publicKey && !pingResult)}
                    className="mt-auto inline-flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-semibold text-primary-foreground transition hover:brightness-110 disabled:opacity-60 lg:mt-8"
                >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    {!publicKey
                        ? 'Connect wallet to continue'
                        : pingResult
                          ? `Create vault · ${total.toFixed(2)} SOL`
                          : 'Verify wallets first (Step 1)'}
                </button>
            </aside>
        </form>
    );
};

export default CreateVaultForm;
