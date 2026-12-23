import { useMemo } from 'react';
import { Routes, Route } from 'react-router-dom';
import { Toaster } from '@/components/ui/toaster';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { PhantomWalletAdapter, SolflareWalletAdapter } from '@solana/wallet-adapter-wallets';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import NotFound from './pages/NotFound';
import Index from './pages/Index';
import Admin from './pages/Admin';
import Partners from './pages/Partners';
import UseCases from './pages/UseCases';
import UseCaseDetail from './pages/UseCaseDetail';
import Roadmap from './pages/Roadmap';
import { DeadBoltProvider } from './hooks/useDeadBolt';
import { FiatProvider } from './hooks/useFiat';
import SiteTracker from './components/SiteTracker';
import { RPC_CONFIG, RPC_ENDPOINT } from './lib/constants';

import '@solana/wallet-adapter-react-ui/styles.css';

const App = () => {
    const endpoint = useMemo(() => RPC_ENDPOINT, []);

    // Backpack and other Wallet Standard wallets are auto-detected by the adapter.
    const wallets = useMemo(() => [new PhantomWalletAdapter(), new SolflareWalletAdapter()], []);

    return (
        <ConnectionProvider endpoint={endpoint} config={RPC_CONFIG}>
            <WalletProvider wallets={wallets} autoConnect>
                <WalletModalProvider>
                    <DeadBoltProvider>
                        <FiatProvider>
                        <SiteTracker />
                        <Routes>
                            <Route path="/" element={<Index />} />
                            <Route path="/partners" element={<Partners />} />
                            <Route path="/use-cases" element={<UseCases />} />
                            <Route path="/use-cases/:slug" element={<UseCaseDetail />} />
                            {/* Public, wallet-free pages: never gated, redirected or wrapped in auth. */}
                            <Route path="/roadmap" element={<Roadmap />} />
                            <Route path="/litepaper" element={<Roadmap />} />
                            <Route path="/admin" element={<Admin />} />
                            <Route path="*" element={<NotFound />} />
                        </Routes>
                        <Toaster />
                        </FiatProvider>
                    </DeadBoltProvider>
                </WalletModalProvider>
            </WalletProvider>
        </ConnectionProvider>
    );
};

export default App;
