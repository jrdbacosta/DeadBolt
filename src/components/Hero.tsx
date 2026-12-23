import { motion } from 'framer-motion';
import { Coins, KeyRound, ShieldAlert, Landmark } from 'lucide-react';
import PricingBadge from './PricingBadge';

const BENEFITS = [
    {
        icon: KeyRound,
        title: '90-Day Claim',
        body: 'If the inactivity timer expires, anyone can submit a claim and the vault pays your preselected backup wallet on-chain.',
        tone: 'text-primary',
    },
    {
        icon: Coins,
        title: 'SOL, USDC, USDT & Every SPL Token',
        body: 'One non-custodial vault holds SOL and any classic SPL token. Rescues and claims sweep all of it to the same wallet.',
        tone: 'text-foreground',
    },
    {
        icon: ShieldAlert,
        title: 'Emergency Kill Switch',
        body: 'Compromised? You or your safe cold wallet can sweep SOL and every token to the safe wallet in one move.',
        tone: 'text-danger',
    },
    {
        icon: Landmark,
        title: 'Hands-Free Crypto Inheritance',
        body: 'No lawyers, no custodians. Your backup wallet inherits through the 90-Day Claim once the timer lapses.',
        tone: 'text-safe',
    },
];

const ease = [0.4, 0, 0.2, 1] as const;

const Hero = ({ annualFeeSol }: { annualFeeSol?: number }) => (
    <section className="relative overflow-hidden">
        <div className="hairline-grid pointer-events-none absolute inset-0" />
        <div className="container relative grid gap-12 pb-14 pt-16 md:pt-24 lg:grid-cols-[1.15fr_1fr] lg:items-end lg:gap-16">
            <div>
                <motion.p
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.5, ease }}
                    className="mb-5 font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground"
                >
                    100% on-chain · self-custody · Solana
                </motion.p>
                <motion.h1
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, delay: 0.05, ease }}
                    className="font-display text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.03em] sm:text-6xl lg:text-[4.4rem]"
                >
                    Your keys.
                    <br />
                    <span className="text-primary">Your exit plan.</span>
                </motion.h1>
                <motion.p
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, delay: 0.12, ease }}
                    className="mt-6 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg"
                >
                    Protect SOL, USDC, USDT, and all Solana SPL tokens in a single non-custodial vault. Set a backup
                    wallet, a safe cold wallet and a check-in timer — the chain handles the rest.
                </motion.p>
                <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.6, delay: 0.2, ease }}
                    className="mt-8"
                >
                    <PricingBadge annualFeeSol={annualFeeSol} />
                </motion.div>
            </div>

            <ol className="flex flex-col gap-3">
                {BENEFITS.map((b, i) => (
                    <motion.li
                        key={b.title}
                        initial={{ opacity: 0, x: 16 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.55, delay: 0.25 + i * 0.08, ease }}
                        className="panel group flex gap-4 p-5 transition-colors duration-300 hover:border-border-strong"
                    >
                        <span className="font-mono text-xs text-muted-foreground/70">0{i + 1}</span>
                        <div className="flex-1">
                            <div className="flex items-center gap-2">
                                <b.icon className={`h-4 w-4 ${b.tone}`} />
                                <h3 className="font-display text-[17px] font-semibold tracking-tight">{b.title}</h3>
                            </div>
                            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{b.body}</p>
                        </div>
                    </motion.li>
                ))}
            </ol>
        </div>
    </section>
);

export default Hero;
