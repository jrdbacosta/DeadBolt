import { useEffect } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import Layout from '@/components/Layout';

type CaseContent = {
    title: string;
    eyebrow: string;
    lead: string;
    roles: { title: string; body: string }[];
    steps: string[];
    boundaries: string[];
    note?: string;
};

const CONTENT: Record<string, CaseContent> = {
    inheritance: {
        title: 'Inheritance',
        eyebrow: 'Use case 01 · Continuity',
        lead: 'Set a backup wallet that can claim the vault after the owner’s inactivity timeout. The destination is chosen in advance and enforced by the V1 program.',
        roles: [
            { title: 'Owner wallet', body: 'Creates and controls the vault, and can check in, deposit, withdraw or change the timeout while the vault remains active.' },
            { title: 'Safe wallet', body: 'The fixed recovery destination for ordinary withdrawals and the Emergency Kill Switch.' },
            { title: 'Backup wallet', body: 'The nominated beneficiary destination. Once the timeout expires, a claim can be submitted and the funds are paid to this wallet.' },
        ],
        steps: [
            'Create a vault and nominate the safe wallet and backup wallet. Neither destination can be the owner wallet that signs creation.',
            'The inactivity timer starts at creation and resets when the owner performs supported activity, including check-in, deposits, withdrawals or a timeout change.',
            'After the timeout passes, any wallet can submit the claim. The claim pays the backup wallet; the timer does not transfer funds automatically.',
            'Until the claim actually lands, the owner can still use the available owner withdrawal or Emergency Kill Switch routes.',
        ],
        boundaries: [
            'The backup wallet is fixed at creation and cannot be replaced in V1. If the beneficiary loses access, the destination cannot simply be redirected to a new wallet.',
            'This is an on-chain continuity tool, not a legal will, probate process or estate-planning instrument.',
            'The claim carries the 0.5% rescue fee. Ordinary withdrawals do not.',
        ],
        note: 'A claim is available after the timeout; it is not an automatic scheduled payment.',
    },
    rescue: {
        title: 'Rescue',
        eyebrow: 'Use case 02 · Emergency exit',
        lead: 'Preconfigure a safe destination so the owner or the safe wallet can trigger an Emergency Kill Switch without choosing a new payout address in the moment.',
        roles: [
            { title: 'Owner wallet', body: 'Can trigger the Emergency Kill Switch or make an ordinary withdrawal while the vault is active.' },
            { title: 'Safe wallet', body: 'The fixed destination for the kill-switch sweep and ordinary withdrawals. The safe wallet can also trigger the sweep.' },
            { title: 'Backup wallet', body: 'The separate destination for a timed claim after the inactivity timeout expires.' },
        ],
        steps: [
            'Create the vault with a safe wallet and a backup wallet. Both destinations are fixed by the program at creation.',
            'If an emergency exit is needed, the owner or safe wallet can trigger the Emergency Kill Switch.',
            'The sweep moves the supported vault balances to the fixed safe wallet and charges the 0.5% rescue fee.',
            'Ordinary owner withdrawals to the safe wallet remain available without a withdrawal fee.',
        ],
        boundaries: [
            'The kill switch moves vault assets; it does not recover or repair a compromised device, seed phrase or wallet.',
            'A person who controls the safe wallet can trigger the sweep. Protect that wallet accordingly.',
            'If the inactivity timeout expires, the backup-wallet claim route is separate from the safe-wallet rescue route.',
        ],
    },
    gift: {
        title: 'Gift',
        eyebrow: 'Use case 03 · Peer-to-peer gift vault',
        lead: 'Create and fund a vault for someone else. Their wallet is the backup destination for the timed claim, while your separate safe wallet preserves your own recovery route.',
        roles: [
            { title: 'Giver / owner', body: 'Creates and funds the vault. The giver remains the owner and can use the available owner routes while the vault is active.' },
            { title: 'Giver’s safe wallet', body: 'A separate address controlled by the giver. It receives ordinary withdrawals and Emergency Kill Switch funds. It must not be the wallet signing the creation transaction.' },
            { title: 'Recipient / backup wallet', body: 'The recipient’s wallet is set as the backup destination. After the inactivity timeout expires, a claim can be submitted and pays this wallet.' },
        ],
        steps: [
            'Connect the giver’s wallet and create the vault.',
            'Set the recipient’s wallet as the backup wallet.',
            'Enable the separate safe-wallet option and enter a different address controlled by the giver. The safe wallet must differ from the connected wallet that signs creation; keep it separate from the recipient’s backup wallet so the two routes serve different purposes.',
            'Choose the inactivity timeout. A 90-day default is suitable as the starting point for the gift experience; the one-minute preset is for Devnet testing only.',
            'The giver can still withdraw to the safe wallet or trigger the Emergency Kill Switch while the vault is active. Once the timeout expires, the claim route pays the recipient’s backup wallet if the claim is submitted.',
        ],
        boundaries: [
            'The timeout does not automatically return the gift to the giver. It opens the claim route to the recipient’s nominated backup wallet.',
            'If the recipient loses access to that backup wallet, V1 cannot redirect the claim to a replacement recipient address.',
            'The giver’s recovery route is the safe wallet. It is not a way to change the recipient’s backup wallet.',
            'This is a peer-to-peer on-chain gift vault, not a merchant gift card: there is no redemption code, merchant settlement, transfer link or merchant-side expiry.',
        ],
        note: 'Beta · Devnet demo. The end-to-end gift experience is still being tested. Keep the Devnet label visible on the demo itself.',
    },
    'ai-agent': {
        title: 'AI Agent / Withdrawal Whitelisting',
        eyebrow: 'Use case 04 · Constrained agent wallet',
        lead: 'Give an AI agent access to an owner wallet while the vault’s exit destinations remain fixed in the on-chain program.',
        roles: [
            { title: 'Owner / agent wallet', body: 'The wallet authorised to perform owner actions. It can check in, deposit, withdraw or change the timeout within the program’s rules.' },
            { title: 'Safe wallet', body: 'The fixed destination for ordinary withdrawals and the Emergency Kill Switch.' },
            { title: 'Backup wallet', body: 'The fixed destination for the timed claim after the inactivity timeout expires.' },
        ],
        steps: [
            'Create the vault with safe and backup destinations that are different from the owner wallet.',
            'The agent may perform supported owner actions, but it cannot choose an arbitrary new payout address for a vault withdrawal.',
            'Ordinary withdrawals and the Emergency Kill Switch route to the fixed safe wallet.',
            'After the inactivity timeout expires, a claim can be submitted by any wallet and pays the fixed backup wallet.',
        ],
        boundaries: [
            'This is not a single-destination guarantee: the safe wallet and backup wallet are two distinct, preconfigured exit destinations.',
            'An agent holding the owner key can still perform the owner actions allowed by the program, including withdrawals to the safe wallet and timeout changes.',
            'The backup wallet becomes reachable through the timed-claim path after expiry; the timer does not move funds automatically.',
        ],
    },
};

const UseCaseDetail = () => {
    const { slug = '' } = useParams();
    const item = CONTENT[slug];

    useEffect(() => {
        if (item) document.title = `${item.title} — DeadBolt Use Cases`;
        return () => { document.title = 'DeadBolt — Your Keys. Your Exit Plan.'; };
    }, [item]);

    if (!item) return <Navigate to="/use-cases" replace />;

    return (
        <Layout>
            <section className="relative overflow-hidden">
                <div className="hairline-grid pointer-events-none absolute inset-0" aria-hidden />
                <div className="container relative py-14 md:py-20">
                    <Link to="/use-cases" className="inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft className="h-4 w-4" /> All use cases</Link>
                    <p className="mt-8 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">{item.eyebrow}</p>
                    <h1 className="mt-3 max-w-4xl font-display text-4xl font-semibold leading-[1.06] tracking-[-0.025em] sm:text-5xl md:text-6xl">{item.title.split(' / ')[0]}{item.title.includes(' / ') && <><br /><span className="text-primary">/ {item.title.split(' / ')[1]}</span></>}</h1>
                    <p className="mt-6 max-w-3xl text-base leading-relaxed text-muted-foreground sm:text-lg">{item.lead}</p>
                    {item.note && <p className="mt-6 inline-flex rounded-md border border-warning/40 bg-warning/[0.06] px-3 py-2 text-xs leading-relaxed text-warning">{item.note}</p>}
                    <div className="mt-8 flex flex-wrap gap-2">
                        <span className="rounded-md border border-border-strong px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">V1 · Devnet</span>
                        {slug === 'gift' && <span className="rounded-md border border-warning/40 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-warning">Beta</span>}
                    </div>
                </div>
            </section>

            <section className="container pb-14 md:pb-20">
                <div className="grid gap-6 border-t border-border pt-8 md:grid-cols-[220px_1fr] md:gap-12">
                    <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">Wallet roles</h2>
                    <div className="grid gap-4 sm:grid-cols-3">
                        {item.roles.map((role, i) => <div key={role.title} className="panel p-5"><span className="font-mono text-xs text-primary">0{i + 1}</span><h3 className="mt-3 font-display text-lg font-semibold">{role.title}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{role.body}</p></div>)}
                    </div>
                </div>
            </section>

            <section className="container pb-14 md:pb-20">
                <div className="grid gap-6 border-t border-border pt-8 md:grid-cols-[220px_1fr] md:gap-12">
                    <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">How it works</h2>
                    <ol className="space-y-5">{item.steps.map((step, i) => <li key={step} className="flex gap-4"><span className="font-mono text-xs text-primary">0{i + 1}</span><p className="max-w-3xl text-[15px] leading-relaxed text-muted-foreground">{step}</p></li>)}</ol>
                </div>
            </section>

            <section className="container pb-20">
                <div className="grid gap-6 border-t border-border pt-8 md:grid-cols-[220px_1fr] md:gap-12">
                    <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">Important boundaries</h2>
                    <div className="max-w-3xl space-y-3">{item.boundaries.map((text) => <p key={text} className="border-l border-border-strong pl-4 text-sm leading-relaxed text-muted-foreground">{text}</p>)}</div>
                </div>
                <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-8">
                    <Link to="/use-cases" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Back to all use cases</Link>
                    <Link to="/" className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:brightness-110">Open DeadBolt Vaults <ArrowRight className="h-4 w-4" /></Link>
                </div>
            </section>
        </Layout>
    );
};

export default UseCaseDetail;
