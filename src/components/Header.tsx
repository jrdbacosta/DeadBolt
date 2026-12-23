import { Link, NavLink } from 'react-router-dom';
import DeadBoltLogo from './DeadBoltLogo';
import WalletButton from './WalletButton';
import CurrencyToggle from './CurrencyToggle';
import { cn } from '@/lib/utils';

const navClass = ({ isActive }: { isActive: boolean }) =>
    cn(
        'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
        isActive ? 'bg-surface-raised text-foreground' : 'text-muted-foreground hover:text-foreground',
    );

const Header = () => {
    const links = (
        <>
            <NavLink to="/" end className={navClass}>
                Vaults
            </NavLink>
            <NavLink to="/roadmap" className={navClass}>
                Litepaper
            </NavLink>
            <NavLink to="/use-cases" className={navClass}>
                Use Cases
            </NavLink>
            <NavLink to="/partners" className={navClass}>
                Partners
            </NavLink>
        </>
    );

    return (
        <header className="sticky top-0 z-30 border-b border-border/70 bg-background/85">
            <div className="container flex h-16 items-center justify-between gap-4">
                <div className="flex items-center gap-6">
                    <Link to="/" className="flex items-center gap-2.5" aria-label="DeadBolt home">
                        <DeadBoltLogo />
                        <span className="font-display text-lg font-semibold tracking-tight">
                            Dead<span className="text-primary">Bolt</span>
                        </span>
                        <span className="ml-1 hidden rounded-md border border-border-strong px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground sm:inline">
                            Devnet
                        </span>
                    </Link>
                    <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
                        {links}
                    </nav>
                </div>
                <div className="flex items-center gap-2">
                    <CurrencyToggle />
                    <WalletButton />
                </div>
            </div>
            <nav className="container flex gap-1 overflow-x-auto pb-2 md:hidden" aria-label="Main mobile">
                {links}
            </nav>
        </header>
    );
};

export default Header;
