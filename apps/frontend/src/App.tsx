import React, { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { TOKEN_KEY, REFRESH_TOKEN_KEY, USER_KEY } from './services/api';
import { AlertTriangle } from 'lucide-react';
import { Navbar } from './components/common/Navbar';
import { Sidebar } from './components/common/Sidebar';
import { CommandPalette } from './components/common/CommandPalette';
import { KeyboardShortcutsModal } from './components/common/KeyboardShortcutsModal';
import { OfflineFailoverBanner } from './components/common/OfflineFailoverBanner';
import { SosBannerAlert } from './components/emergency/SosBannerAlert';
import { LoginPage } from './pages/LoginPage';

// Lazy load operational screens so Leaflet/Recharts don't block auth rendering
const DashboardPage = React.lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const SosAlertsPage = React.lazy(() =>
  import('./pages/SosAlertsPage').then((m) => ({ default: m.SosAlertsPage }))
);
const HazardsPage = React.lazy(() =>
  import('./pages/HazardsPage').then((m) => ({ default: m.HazardsPage }))
);
const SafeWalksPage = React.lazy(() =>
  import('./pages/SafeWalksPage').then((m) => ({ default: m.SafeWalksPage }))
);
const AnalyticsPage = React.lazy(() =>
  import('./pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const DiagnosticsPage = React.lazy(() =>
  import('./pages/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage }))
);
const LogsPage = React.lazy(() =>
  import('./pages/LogsPage').then((m) => ({ default: m.LogsPage }))
);
const UsersPage = React.lazy(() =>
  import('./pages/UsersPage').then((m) => ({ default: m.UsersPage }))
);
const FlaggedAccountsPage = React.lazy(() =>
  import('./pages/FlaggedAccountsPage').then((m) => ({ default: m.FlaggedAccountsPage }))
);
const SettingsPage = React.lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const SafetyOpsPage = React.lazy(() =>
  import('./pages/SafetyOpsPage').then((m) => ({ default: m.SafetyOpsPage }))
);
const SupportReportsPage = React.lazy(() =>
  import('./pages/SupportReportsPage').then((m) => ({ default: m.SupportReportsPage }))
);
const TrackWalkPage = React.lazy(() =>
  import('./pages/TrackWalkPage').then((m) => ({ default: m.TrackWalkPage }))
);

// High-visibility Error Boundary
interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('[SAFORA ErrorBoundary Caught]:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-obsidian-950 flex flex-col items-center justify-center p-6 text-white font-mono">
          <div className="p-6 rounded-2xl bg-red-950/80 border border-red-500/50 max-w-2xl w-full space-y-4 shadow-2xl">
            <h2 className="text-lg font-bold text-red-400 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400 inline" /> SAFORA Application Runtime Error
            </h2>
            <p className="text-xs text-red-200">{this.state.error?.message}</p>
            {import.meta.env.DEV && this.state.error?.stack && (
              <pre className="text-[11px] p-4 rounded-xl bg-black/60 overflow-x-auto text-red-300 max-h-60">
                {this.state.error.stack}
              </pre>
            )}
            <button
              onClick={() => {
                localStorage.removeItem(TOKEN_KEY);
                localStorage.removeItem(REFRESH_TOKEN_KEY);
                localStorage.removeItem(USER_KEY);
                window.location.href = '/login';
              }}
              className="px-4 py-2 bg-red-600 hover:bg-red-500 rounded-xl text-xs font-semibold text-white transition-colors"
            >
              Clear Session &amp; Return to Login
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Layout wrapper for authenticated command views
const AdminLayout: React.FC = () => {
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (e.key === '?' && !isInput) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (e.key.toLowerCase() === 'm' && !isInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const currentMuted = localStorage.getItem('safora_sound_alerts') === 'false';
        const nextMuted = !currentMuted;
        localStorage.setItem('safora_sound_alerts', nextMuted ? 'false' : 'true');
        window.dispatchEvent(new CustomEvent('safora:sound-toggle', { detail: { muted: nextMuted } }));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="min-h-screen bg-obsidian-900 text-gray-100 flex flex-col">
      <Navbar
        onToggleMobileMenu={() => setMobileMenuOpen(!mobileMenuOpen)}
        isMobileMenuOpen={mobileMenuOpen}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />
      <div className="flex-1 flex relative">
        <Sidebar
          isOpenMobile={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
        <div className="flex-1 flex flex-col min-w-0">
          <div className="sticky top-16 z-20 flex flex-col">
            <OfflineFailoverBanner />
            <SosBannerAlert />
          </div>
          <main className="flex-1 overflow-x-hidden min-h-[calc(100vh-4rem)] w-full max-w-full">
            <Suspense
              fallback={
                <div className="min-h-[400px] flex items-center justify-center text-indigo-400 font-mono text-xs">
                  Loading Operations Canvas...
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
      />
      <KeyboardShortcutsModal
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
    </div>
  );
};

// Route guard that restricts admin-only telemetry views
const AdminOnlyRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  if (isLoading) {
    return (
      <div className="min-h-[400px] flex items-center justify-center text-indigo-400 font-mono text-xs">
        Verifying Operator Clearance...
      </div>
    );
  }
  if (user?.role !== 'admin') {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
};

// Route controller that enforces authentication
const AppRoutes: React.FC = () => {
  const { isAuthenticated, isLoading, user, logout } = useAuth();
  const isStaff = user?.role === 'admin' || user?.role === 'moderator';

  return (
    <Routes>
      {/* Public Guardian Live-Tracking Link (TRK-6 — read-only, token-gated) */}
      <Route
        path="/track"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-slate-950 flex items-center justify-center text-indigo-400 font-mono text-xs">
                Loading live location...
              </div>
            }
          >
            <TrackWalkPage />
          </Suspense>
        }
      />
      <Route
        path="/track/:token"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-slate-950 flex items-center justify-center text-indigo-400 font-mono text-xs">
                Loading live location...
              </div>
            }
          >
            <TrackWalkPage />
          </Suspense>
        }
      />

      {/* Public Login Screen */}
      <Route
        path="/login"
        element={
          isAuthenticated && isStaff ? (
            <Navigate to="/" replace />
          ) : (
            <LoginPage />
          )
        }
      />

      {/* Authenticated Command Center Routes */}
      <Route
        path="/"
        element={
          !isAuthenticated ? (
            <Navigate to="/login" replace />
          ) : !user ? (
            <div className="min-h-screen bg-obsidian-950 flex flex-col items-center justify-center p-6 text-indigo-400 font-mono text-xs gap-4 text-center">
              {isLoading ? (
                <span>Verifying Operator Clearance...</span>
              ) : (
                <>
                  <p className="text-amber-300">
                    Unable to verify session. Please refresh or sign in again.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold transition-colors"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        window.location.href = '/login';
                      }}
                      className="px-4 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/15 text-gray-200 font-semibold transition-colors"
                    >
                      Sign Out
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : user.role !== 'admin' && user.role !== 'moderator' ? (
            <Navigate to="/login" replace />
          ) : (
            <SocketProvider>
              <AdminLayout />
            </SocketProvider>
          )
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="sos" element={<SosAlertsPage />} />
        <Route path="hazards" element={<HazardsPage />} />
        <Route path="safewalks" element={<SafeWalksPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route
          path="flagged-accounts"
          element={
            <AdminOnlyRoute>
              <FlaggedAccountsPage />
            </AdminOnlyRoute>
          }
        />
        <Route
          path="diagnostics"
          element={
            <AdminOnlyRoute>
              <DiagnosticsPage />
            </AdminOnlyRoute>
          }
        />
        <Route
          path="logs"
          element={
            <AdminOnlyRoute>
              <LogsPage />
            </AdminOnlyRoute>
          }
        />
        <Route
          path="safety-ops"
          element={
            <AdminOnlyRoute>
              <SafetyOpsPage />
            </AdminOnlyRoute>
          }
        />
        <Route path="support" element={<SupportReportsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>

      {/* Fallback route */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
};

export default App;
