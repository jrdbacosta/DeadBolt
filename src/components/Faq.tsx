import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { explorerAddress } from '@/lib/constants';
import { programId } from '@/lib/configAddress';
import ProgramImmutabilityBadge from './ProgramImmutabilityBadge';

const Code = ({ children }: { children: React.ReactNode }) => (
    <code className="rounded bg-surface-sunken px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">{children}</code>
);

const FAQS: { q: string; a: React.ReactNode }[] = [
    {
        q: 'Can you access my funds?',
        a: (
            <>
                No. DeadBolt is 100% non-custodial. Each vault's funds sit in its own Solana Program Derived Address
                (PDA), and only the program's rules can move them: you can withdraw or close the vault (0% fee, always
                paid to your Safe Cold Wallet), you or
                your safe wallet can trigger the <span className="text-foreground">Emergency Kill Switch</span>, and once the timer runs out, anyone can submit the <span className="text-foreground">90-Day Claim</span>, which pays only to your fixed backup wallet.
                The smart contract has <span className="text-foreground">no admin withdrawal function</span>. Only two fees
                ever leave a vault: the annual renewal and the 0.5% rescue fee. Each vault permanently locks in today's
                0.15 SOL/yr and 0.5% terms for life.
            </>
        ),
    },
    {
        q: 'Can DeadBolt be hacked or altered by admins?',
        a: (
            <>
                Like any on-chain smart contract, DeadBolt carries inherent blockchain software risk. Isolated Solana PDAs
                remove the most common causes of crypto hacks: there is{' '}
                <span className="text-foreground">no private key controlling your vault</span>, no pooled treasury for
                attackers to target, and your Safe and Backup wallet addresses are permanently locked at creation and
                enforced by strict Anchor account constraints, even if your daily device is compromised.
                <br />
                <br />
                <span className="text-foreground">
                    Even a fully compromised owner hot key cannot withdraw funds back to itself.
                </span>{' '}
                Every exit routes strictly to <Code>safe_wallet</Code> or <Code>backup_wallet</Code>: normal withdrawals,
                vault closures and the Emergency Kill Switch pay out only to your Safe Cold Wallet, and the 90-Day Claim
                pays out only to your backup wallet. No instruction in the program can send vault funds to the owner wallet
                or any other address.
                <br />
                <br />
                No admin function can withdraw, sweep or redirect vault funds, and there is no pause switch: withdrawals,
                the Emergency Kill Switch and the 90-Day Claim always work. Each vault permanently locks in today's 0.15
                SOL/yr and 0.5% terms for life. The program is built with zero external DeFi dependencies, using only core
                Anchor and native Solana token programs.
                <br />
                <br />
                On Devnet, upgrade authority is retained so we can ship fixes. V1 is intended to be permanently frozen on Mainnet
                after release (<Code>Upgrade Authority: None</Code>). The 10 SOL cap applies to SOL held by each vault;
                classic SPL token deposits are not subject to that SOL cap. V2 will be a separate Program ID, and moving to it is a free self-migration:
                close your V1 vault (0% fee, rent back) and open a V2 one.
            </>
        ),
    },
    {
        q: 'What if your website goes offline?',
        a: (
            <>
                Your vault lives permanently on the Solana blockchain, not on our servers. If this site disappears, your
                any wallet can still submit the 90-Day Claim (<Code>claim_expired_vault</Code>), which pays to the fixed backup
                wallet. The owner or safe wallet can trigger the Emergency Kill Switch (<Code>trigger_kill_switch</Code>)
                directly on-chain, using the program's Anchor IDL, a simple script or any
                open-source frontend. The program is publicly viewable on{' '}
                <a href={explorerAddress(programId)} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
                    Solana Explorer
                </a>
                .
            </>
        ),
    },
    {
        q: 'How does the 90-day check-in timer work?',
        a: (
            <>
                Each vault has a countdown, 90 days by default. Pick a preset from 30 days to a year, or set any custom value from 1 day to 10 years. A check-in, SOL or token deposit or withdrawal, or a timeout change by your owner wallet resets it. If the timer reaches zero, the 90-Day Claim
                opens: anyone can trigger the release, but funds only ever go to the backup wallet you set.
            </>
        ),
    },
    {
        q: 'What if the vault can’t cover the 0.15 SOL renewal?',
        a: (
            <>
                The renewal is skipped. Nothing breaks and nothing is locked. Check-ins, withdrawals, the Emergency Kill
                Switch and the 90-Day Claim all keep working: a lapsed renewal never blocks either. My Vaults warns you
                when a vault (for example a USDC-heavy one) holds less than 0.15 SOL. Top up and the fee is collected at
                your next check-in.
            </>
        ),
    },
    {
        q: 'How much can one vault hold?',
        a: (
            <>
                DeadBolt V1 has a 10 SOL cap on the SOL held in each vault. That cap does not apply to classic SPL token deposits,
                which are governed by their token balances rather than the SOL cap. You can open several vaults. V2 is
                planned as a separate contract for larger vaults and staking.
            </>
        ),
    },
    {
        q: 'Which assets are supported?',
        a: (
            <>
                Protect SOL, USDC, USDT, and all Solana SPL tokens in a single non-custodial vault. Any token on the
                classic SPL Token Program can be deposited, and each one gets its own token account owned by your vault
                PDA. The Emergency Kill Switch and the 90-Day Claim rescue everything: SOL is swept right away, and every token balance
                is swept to the same destination wallet with the same rescue fee. Token-2022 tokens aren't supported yet.
            </>
        ),
    },
];

const Faq = () => (
    <section className="container pb-20" aria-labelledby="faq-heading">
        <div className="grid gap-8 border-t border-border pt-14 lg:grid-cols-[1fr_1.6fr] lg:gap-16">
            <div>
                <p className="font-mono text-xs uppercase tracking-[0.2em] text-muted-foreground">Questions</p>
                <h2 id="faq-heading" className="mt-3 font-display text-3xl font-semibold leading-[1.1] tracking-[-0.02em] sm:text-4xl">
                    Trust the code,
                    <br />
                    <span className="text-primary">not us.</span>
                </h2>
                <p className="mt-5 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
                    No software on earth is 100% immune to risk, which is why DeadBolt is engineered to minimize the blast
                    radius. Your isolated Solana PDA vault has no private key to steal, no pooled funds to drain, and
                    strictly locked Safe and Backup destinations that cannot be changed after creation.
                </p>
                <ProgramImmutabilityBadge className="mt-6 max-w-sm" />
            </div>
            <Accordion type="single" collapsible defaultValue="item-0" className="w-full">
                {FAQS.map((f, i) => (
                    <AccordionItem key={f.q} value={`item-${i}`} className="border-border">
                        <AccordionTrigger className="gap-4 py-5 text-left font-display text-[17px] font-medium tracking-tight hover:no-underline">
                            <span className="flex items-baseline gap-4">
                                <span className="font-mono text-xs text-muted-foreground/70">0{i + 1}</span>
                                {f.q}
                            </span>
                        </AccordionTrigger>
                        <AccordionContent className="pb-5 pl-9 text-[15px] leading-relaxed text-muted-foreground">
                            {f.a}
                        </AccordionContent>
                    </AccordionItem>
                ))}
            </Accordion>
        </div>
    </section>
);

export default Faq;
