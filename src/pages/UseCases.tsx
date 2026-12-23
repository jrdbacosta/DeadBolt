import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Gift, KeyRound, ShieldAlert, Bot } from 'lucide-react';
import Layout from '@/components/Layout';

const CASES = [
    { slug: 'inheritance', number: '01', title: 'Inheritance', icon: KeyRound, summary: 'A preselected backup wallet can claim the vault after the owner’s inactivity timer expires.', detail: 'A non-custodial on-chain continuity plan — not a legal will.' },
    { slug: 'rescue', number: '02', title: 'Rescue', icon: ShieldAlert, summary: 'The owner or safe wallet can trigger the Emergency Kill Switch to move assets to the fixed safe destination.', detail: 'A preconfigured exit route, not recovery of a compromised wallet.' },
    { slug: 'gift', number: '03', title: 'Gift', icon: Gift, summary: 'Fund a vault for someone else, with their wallet as the timed-claim destination and your separate safe wallet as your recovery route.', detail: 'A peer-to-peer gift vault — not a merchant gift card.' },
    { slug: 'ai-agent', number: '04', title: 'AI Agent / Withdrawal Whitelisting', icon: Bot, summary: 'Give an agent a constrained vault role while keeping the exit destinations fixed by the program.', detail: 'A fixed-destination control, not a promise that funds can only ever reach one wallet.' },
];

const UseCases = () => {
    useEffect(() => {
        document.title = 'Use Cases — DeadBolt';
        return () => { document.title = 'DeadBolt — Your Keys. Your Exit Plan.'; };
    }, []);

    return (
        <Layout>
            <section className="relative overflow-hidden">
                <div className="hairline-grid pointer-events-none absolute inset-0" aria-hidden />
                <div className="container relative py-14 md:py-20">
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">Use cases · V1 mechanics</p>
                    <h1 className="mt-3 max-w-4xl font-display text-4xl font-semibold leading-[1.06] tracking-[-0.025em] sm:text-5xl md:text-6xl">
                        One vault system.<br /><span className="text-primary">Four practical uses.</span>
                    </h1>
                    <p className="mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                        Each example uses the same existing DeadBolt V1 vault. The use case changes how you configure and explain the wallet roles — not the underlying contract.
                    </p>
                    <div className="mt-8 flex flex-wrap gap-3 text-xs">
                        <span className="rounded-md border border-border-strong px-3 py-1.5 font-mono uppercase tracking-wider text-muted-foreground">Devnet demo</span>
                        <span className="rounded-md border border-border-strong px-3 py-1.5 font-mono uppercase tracking-wider text-muted-foreground">Same V1 program</span>
                    </div>
                </div>
            </section>

            <section className="container pb-16 md:pb-24">
                <div className="grid gap-4 md:grid-cols-2">
                    {CASES.map((item) => (
                        <Link key={item.slug} to={`/use-cases/${item.slug}`} className="panel group flex min-h-56 flex-col p-6 transition-colors hover:border-border-strong sm:p-8">
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-xs text-primary">{item.number}</span>
                                <item.icon className="h-5 w-5 text-muted-foreground transition-colors group-hover:text-primary" />
                            </div>
                            <h2 className="mt-6 font-display text-2xl font-semibold tracking-tight">{item.title}</h2>
                            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.summary}</p>
                            <div className="mt-auto flex items-center justify-between gap-4 pt-6">
                                <span className="text-xs text-muted-foreground">{item.detail}</span>
                                <ArrowRight className="h-4 w-4 shrink-0 text-primary" />
                            </div>
                        </Link>
                    ))}
                </div>
            </section>

            <section className="container pb-20">
                <div className="grid gap-6 border-t border-border pt-8 md:grid-cols-[220px_1fr] md:gap-12">
                    <h2 className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">Shared V1 mechanics</h2>
                    <div className="grid gap-5 sm:grid-cols-2">
                        <div><h3 className="font-display text-lg font-semibold">Fixed destinations</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">Each vault has a safe wallet and a backup wallet set at creation. The owner’s signing wallet cannot be used as either destination.</p></div>
                        <div><h3 className="font-display text-lg font-semibold">Inactivity timer</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">90 days is the standard default. Once the timeout passes, any wallet can submit the claim, but the funds go only to the nominated backup wallet.</p></div>
                        <div><h3 className="font-display text-lg font-semibold">Fees</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">The owner pays the 0.15 SOL first-year fee at creation. Each later annual renewal is auto-debited from the vault balance. A 0.5% rescue fee applies to the Emergency Kill Switch and timed claim; ordinary withdrawals have no fee.</p></div>
                        <div><h3 className="font-display text-lg font-semibold">No automatic transfer</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">The timer makes a claim available; it does not move funds by itself. The claim must be submitted on-chain.</p></div>
                    </div>
                </div>
                <p className="mt-8 max-w-3xl text-xs leading-relaxed text-muted-foreground">These pages describe the current V1 behaviour. They do not describe escrow, merchant redemption, conditional payments, or any feature that requires a contract change. The live demo is on Devnet.</p>
            </section>
        </Layout>
    );
};

export default UseCases;
