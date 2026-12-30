import React, { useState, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  AlertTriangle,
  Flame,
  Footprints,
  BarChart3,
  Users,
  Flag,
  Server,
  Terminal,
  Settings,
  Shield,
  ShieldAlert,
  LifeBuoy,
  X,
} from 'lucide-react';
import { useSocket } from '../../context/SocketContext';
import { useAuth } from '../../context/AuthContext';
import { sosService } from '../../services/sosService';
import { reportService } from '../../services/reportService';
import { abuseFlagService } from '../../services/abuseFlagService';
import { apiClient } from '../../services/api';

interface SidebarProps {
  activeSosCount?: number;
  unmoderatedCount?: number;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeSosCount = 0,
  unmoderatedCount = 0,
  isOpenMobile = false,
  onCloseMobile,
}) => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const { activeEmergency, isConnected } = useSocket();
  const [internalActiveSosIds, setInternalActiveSosIds] = useState<Set<string>>(new Set());
  const [internalHazardsCount, setInternalHazardsCount] = useState<number>(0);
  const [internalFlaggedCount, setInternalFlaggedCount] = useState<number>(0);
  const [internalSupportOpenCount, setInternalSupportOpenCount] = useState<number>(0);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsBrowserOnline(true);
    const handleOffline = () => setIsBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const fetchLiveBadgeCounts = async () => {
    try {
      const [alerts, pendingReports, openFlags, openSupport] = await Promise.allSettled([
        sosService.getAdminAlerts(),
        reportService.getReportsPaginated(1, 1, 'active'),
        isAdmin ? abuseFlagService.getAbuseFlags('open') : Promise.resolve(null),
        apiClient.get('/support?status=open'),
      ]);
      if (alerts.status === 'fulfilled') {
        const activeIds = new Set(
          alerts.value
            .filter((a) => a.status !== 'resolved')
            .map((a) => String(a.id))
        );
        setInternalActiveSosIds(activeIds);
      }
      if (pendingReports.status === 'fulfilled') {
        const total =
          pendingReports.value.pagination?.totalCount ??
          pendingReports.value.reports.filter((r) => r.status === 'active').length;
        setInternalHazardsCount(total);
      }
      if (isAdmin && openFlags.status === 'fulfilled' && openFlags.value) {
        setInternalFlaggedCount(
          openFlags.value.counts?.open ?? openFlags.value.flags.length
        );
      }
      if (openSupport.status === 'fulfilled' && openSupport.value) {
        const reportsList = openSupport.value.data?.reports;
        setInternalSupportOpenCount(
          Array.isArray(reportsList) ? reportsList.length : 0
        );
      }
    } catch {
      // Background count fetch failure handled gracefully
    }
  };

  useEffect(() => {
    fetchLiveBadgeCounts();
    const timer = setInterval(() => {
      if (document.hidden) return;
      fetchLiveBadgeCounts();
    }, 30000);
    const onVisibilityChange = () => {
      if (!document.hidden) fetchLiveBadgeCounts();
    };
    const onFlagsUpdated = () => {
      if (isAdmin) fetchLiveBadgeCounts();
    };
    const onSupportUpdated = () => {
      fetchLiveBadgeCounts();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('safora:abuse-flags-updated', onFlagsUpdated);
    window.addEventListener('safora:support-reports-updated', onSupportUpdated);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('safora:abuse-flags-updated', onFlagsUpdated);
      window.removeEventListener('safora:support-reports-updated', onSupportUpdated);
    };
  }, [isAdmin]);

  const internalSosCount = internalActiveSosIds.size;
  const activeEmergencyId = activeEmergency != null ? String(activeEmergency.alertId) : null;
  const unionSosCount =
    activeEmergencyId && !internalActiveSosIds.has(activeEmergencyId)
      ? internalSosCount + 1
      : internalSosCount;
  const effectiveSosCount = Math.max(unionSosCount, activeSosCount);

  const effectiveHazardCount = internalHazardsCount || unmoderatedCount;

  const navItems = [
    {
      to: '/',
      label: 'Command Center',
      icon: LayoutDashboard,
      badge: null,
    },
    {
      to: '/sos',
      label: 'SOS Emergency Queue',
      icon: Flame,
      badge: effectiveSosCount > 0 ? effectiveSosCount : null,
      badgeVariant: 'danger',
    },
    {
      to: '/hazards',
      label: 'Hazard Moderation',
      icon: AlertTriangle,
      badge: effectiveHazardCount > 0 ? effectiveHazardCount : null,
      badgeVariant: 'warning',
    },
    {
      to: '/safewalks',
      label: 'Safe Walk Radar',
      icon: Footprints,
      badge: null,
    },
    {
      to: '/analytics',
      label: 'Safety Intelligence',
      icon: BarChart3,
      badge: null,
    },
    {
      to: '/users',
      label: 'User Directory',
      icon: Users,
      badge: null,
    },
    {
      to: '/flagged-accounts',
      label: 'Flagged Accounts',
      icon: Flag,
      badge: isAdmin && internalFlaggedCount > 0 ? internalFlaggedCount : null,
      badgeVariant: 'danger',
      adminOnly: true,
    },
    {
      to: '/diagnostics',
      label: 'System Diagnostics',
      icon: Server,
      badge: null,
      adminOnly: true,
    },
    {
      to: '/logs',
      label: 'Crash & System Logs',
      icon: Terminal,
      badge: null,
      adminOnly: true,
    },
    {
      to: '/safety-ops',
      label: 'Safety Ops & Audit',
      icon: ShieldAlert,
      badge: null,
      adminOnly: true,
    },
    {
      to: '/support',
      label: 'Support Reports',
      icon: LifeBuoy,
      badge: internalSupportOpenCount > 0 ? internalSupportOpenCount : null,
      badgeVariant: 'warning',
    },
    {
      to: '/settings',
      label: 'Settings & Security',
      icon: Settings,
      badge: null,
    },
  ].filter((item) => !item.adminOnly || isAdmin);

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-md z-[9998] md:hidden animate-in fade-in duration-200"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Element */}
      <aside
        className={`fixed md:sticky top-0 md:top-16 z-[9999] md:z-20 w-72 md:w-64 border-r border-white/10 bg-obsidian-850/[0.98] md:bg-obsidian-850/95 backdrop-blur-xl flex flex-col justify-between shrink-0 h-screen md:h-[calc(100vh-4rem)] transition-transform duration-200 ease-in-out shadow-2xl md:shadow-none ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Navigation Section */}
        <div className="p-4 space-y-1 overflow-y-auto">
          {/* Mobile Drawer Header with Close Button */}
          <div className="flex items-center justify-between pb-3 mb-2 border-b border-white/10 md:hidden">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-indigo-600/20 text-indigo-400 border border-indigo-500/30">
                <Shield className="w-4 h-4" />
              </div>
              <span className="font-bold text-white text-sm">SAFORA Command</span>
            </div>
            <button
              onClick={onCloseMobile}
              className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
              aria-label="Close navigation drawer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="px-3 py-2 text-[10px] font-mono uppercase tracking-widest text-gray-500 font-semibold">
            Operational Views
          </div>

          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => {
                  if (onCloseMobile) onCloseMobile();
                }}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 shadow-indigo-950/40 shadow-sm'
                      : 'text-gray-400 hover:text-gray-200 hover:bg-obsidian-700/50'
                  }`
                }
              >
                <div className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </div>

                {item.badge !== null && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-mono font-bold ${
                      item.badgeVariant === 'danger'
                        ? 'bg-red-500/20 text-red-400 border border-red-500/40 animate-pulse'
                        : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </div>

        {/* Real-time Status Card at Bottom */}
        <div className="p-4 border-t border-white/10 shrink-0">
          <div className="p-3 rounded-xl bg-obsidian-800/80 border border-white/5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-400 font-medium">Live Dispatch</span>
              <span
                className={`font-mono text-[11px] flex items-center gap-1 ${
                  isConnected ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isConnected ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                ></span>
                {isConnected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-400 font-medium">Network</span>
              <span
                className={`font-mono text-[11px] ${
                  isBrowserOnline ? 'text-indigo-400' : 'text-red-400'
                }`}
              >
                {isBrowserOnline ? 'Browser Online' : 'Offline'}
              </span>
            </div>
            {isAdmin && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-400 font-medium">Full Telemetry</span>
                <NavLink
                  to="/diagnostics"
                  onClick={onCloseMobile}
                  className="text-indigo-400 hover:text-indigo-300 font-mono text-[11px]"
                >
                  Open Diagnostics
                </NavLink>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
