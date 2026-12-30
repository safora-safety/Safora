import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  abuseFlagService,
  AbuseFlag,
  AbuseFlagCounts,
  AbuseFlagStatus,
  GlobalBlockSummary,
} from '../services/abuseFlagService';
import { StatCard } from '../components/common/StatCard';
import { Badge, BadgeVariant } from '../components/common/Badge';
import { formatSafeDate } from '../utils/coord';
import {
  Flag,
  CheckCircle2,
  XCircle,
  AlertCircle,
  RefreshCw,
  ExternalLink,
  Users,
  ShieldAlert,
  Clock,
  FileWarning,
  MessageSquareWarning,
  Ban,
} from 'lucide-react';

type FilterTab = 'all' | 'blocks' | AbuseFlagStatus;

export const FlaggedAccountsPage: React.FC = () => {
  const [flags, setFlags] = useState<AbuseFlag[]>([]);
  const [counts, setCounts] = useState<AbuseFlagCounts>({
    open: 0,
    actioned: 0,
    dismissed: 0,
  });
  const [statusFilter, setStatusFilter] = useState<FilterTab>('open');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<GlobalBlockSummary>({
    chatBlocks: [],
    guardianBlocks: [],
  });
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | number | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flagsReqSeqRef = useRef(0);
  const blocksReqSeqRef = useRef(0);

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const loadFlags = useCallback(async (silent = false) => {
    const seq = ++flagsReqSeqRef.current;
    if (!silent) setIsLoading(true);
    setLoadError(null);
    try {
      const res = await abuseFlagService.getAbuseFlags(
        statusFilter === 'all' || statusFilter === 'blocks' ? undefined : statusFilter
      );
      if (seq !== flagsReqSeqRef.current) return;
      setFlags(res.flags);
      setCounts(res.counts);
    } catch (err: any) {
      if (seq !== flagsReqSeqRef.current) return;
      if (!silent) setFlags([]);
      setLoadError(
        err?.response?.data?.message ||
          'Unable to load flagged accounts queue from the backend API.'
      );
    } finally {
      if (seq === flagsReqSeqRef.current && !silent) {
        setIsLoading(false);
      }
    }
  }, [statusFilter]);

  const loadBlocks = useCallback(async () => {
    const seq = ++blocksReqSeqRef.current;
    setLoadingBlocks(true);
    setLoadError(null);
    try {
      const summary = await abuseFlagService.getGlobalBlocks();
      if (seq !== blocksReqSeqRef.current) return;
      setBlocks(summary);
    } catch (err: any) {
      if (seq !== blocksReqSeqRef.current) return;
      setBlocks({ chatBlocks: [], guardianBlocks: [] });
      setLoadError(
        err?.response?.data?.message ||
          'Unable to load block lists from the backend API.'
      );
    } finally {
      if (seq === blocksReqSeqRef.current) {
        setLoadingBlocks(false);
      }
    }
  }, []);

  useEffect(() => {
    if (statusFilter === 'blocks') {
      loadBlocks();
    } else {
      loadFlags();
    }
  }, [statusFilter, loadFlags, loadBlocks]);

  const handleReview = async (flag: AbuseFlag, nextStatus: 'actioned' | 'dismissed') => {
    const actionLabel = nextStatus === 'actioned' ? 'Mark Actioned' : 'Dismiss';
    const userLabel = flag.flaggedUserName || flag.flaggedUserEmail || `User #${flag.flaggedUserId}`;
    if (
      !window.confirm(
        `${actionLabel} flag #${flag.id} for "${userLabel}"? This updates the review record only and does not automatically suspend the account.`
      )
    ) {
      return;
    }
    setReviewingId(flag.id);
    try {
      const updated = await abuseFlagService.reviewAbuseFlag(flag.id, nextStatus);
      window.dispatchEvent(new CustomEvent('safora:abuse-flags-updated'));
      showToast(
        'success',
        nextStatus === 'actioned'
          ? 'Flag marked as actioned. No account was suspended automatically — use User Directory to suspend explicitly if needed.'
          : 'Flag dismissed.'
      );
      setFlags((prev) => {
        if (statusFilter === 'open') {
          return prev.filter((item) => item.id !== flag.id);
        }
        return prev.map((item) =>
          item.id === flag.id
            ? {
                ...item,
                status: nextStatus,
                reviewedByUserId: updated.reviewedByUserId ?? item.reviewedByUserId,
                reviewedByName: updated.reviewedByName ?? item.reviewedByName,
                reviewedAt: updated.reviewedAt ?? item.reviewedAt,
                flaggedUserOpenFlagsCount:
                  flag.status === 'open'
                    ? Math.max(0, item.flaggedUserOpenFlagsCount - 1)
                    : item.flaggedUserOpenFlagsCount,
              }
            : item
        );
      });
      // Re-sync joined metadata & exact server counts cleanly without wiping rows on transient error
      await loadFlags(true);
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message ||
          `Failed to mark flag as ${nextStatus}.`
      );
    } finally {
      setReviewingId(null);
    }
  };

  const getStatusBadgeVariant = (status: AbuseFlagStatus): BadgeVariant => {
    switch (status) {
      case 'open':
        return 'warning';
      case 'actioned':
        return 'success';
      case 'dismissed':
        return 'neutral';
    }
  };

  const getRoleBadgeVariant = (role?: string): BadgeVariant => {
    switch (role) {
      case 'admin':
        return 'purple';
      case 'moderator':
        return 'info';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed top-20 right-6 z-[10100] flex items-center gap-2.5 px-4 py-3 rounded-xl border text-xs font-mono shadow-2xl backdrop-blur-md max-w-md animate-in fade-in slide-in-from-top-4 ${
            toast.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
              : 'bg-red-950/90 border-red-500/50 text-red-200'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white tracking-tight flex items-center gap-2.5">
            <Flag className="w-6 h-6 text-amber-400" />
            <span>Flagged Accounts Queue</span>
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            Admin-only review of moderator-reported accounts and linked evidence reports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/users"
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 font-semibold text-xs transition-colors"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Open User Directory</span>
          </Link>

          <button
            onClick={() => (statusFilter === 'blocks' ? loadBlocks() : loadFlags())}
            disabled={isLoading || loadingBlocks}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-gray-300 font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading || loadingBlocks ? 'animate-spin' : ''}`} />
            <span>{statusFilter === 'blocks' ? 'Refresh Blocks' : 'Refresh Queue'}</span>
          </button>
        </div>
      </div>

      {/* Explicit Policy Banner */}
      <div className="p-3.5 rounded-xl bg-obsidian-850 border border-amber-500/30 text-amber-200/90 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Marking a flag as <strong className="text-white">Actioned</strong> or{' '}
            <strong className="text-white">Dismissed</strong> updates the review record only — it
            does not suspend the account automatically. Visit the{' '}
            <Link to="/users" className="text-indigo-300 underline hover:text-indigo-200">
              User Directory
            </Link>{' '}
            to explicitly suspend or reinstate accounts.
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span>{loadError}</span>
          <button
            onClick={() => (statusFilter === 'blocks' ? loadBlocks() : loadFlags())}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Open"
          value={counts.open}
          subtitle={statusFilter === 'open' ? 'Active filter' : 'Click to review open flags'}
          icon={Clock}
          variant="warning"
          pulse={counts.open > 0}
          onClick={() => setStatusFilter('open')}
        />
        <StatCard
          title="Actioned"
          value={counts.actioned}
          subtitle={statusFilter === 'actioned' ? 'Active filter' : 'Click to view actioned flags'}
          icon={CheckCircle2}
          variant="success"
          onClick={() => setStatusFilter('actioned')}
        />
        <StatCard
          title="Dismissed"
          value={counts.dismissed}
          subtitle={
            statusFilter === 'dismissed' ? 'Active filter' : 'Click to view dismissed flags'
          }
          icon={XCircle}
          variant="info"
          onClick={() => setStatusFilter('dismissed')}
        />
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 p-1 rounded-xl bg-obsidian-850 border border-white/10 w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'open', label: `Open (${counts.open})` },
            { id: 'actioned', label: `Actioned (${counts.actioned})` },
            { id: 'dismissed', label: `Dismissed (${counts.dismissed})` },
            { id: 'all', label: 'All Flags' },
            { id: 'blocks', label: 'Block Lists' },
          ] as Array<{ id: FilterTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => setStatusFilter(tab.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
              statusFilter === tab.id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-gray-400 hover:text-white hover:bg-obsidian-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Queue List / Block Lists */}
      {statusFilter === 'blocks' ? (
        <div className="space-y-4">
          {loadingBlocks ? (
            <div className="p-12 rounded-2xl bg-obsidian-850 border border-white/10 text-center text-gray-400 font-mono text-xs">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-400" />
              Loading chat and guardian block lists...
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-obsidian-850 border border-white/10 space-y-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Ban className="w-4 h-4 text-rose-400" />
                  <span>Chat Blocks ({blocks.chatBlocks.length})</span>
                </h2>
                {loadError ? (
                  <p className="text-xs font-mono text-red-300/80">Unable to load chat blocks.</p>
                ) : blocks.chatBlocks.length === 0 ? (
                  <p className="text-xs font-mono text-gray-500">No chat blocks recorded.</p>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {blocks.chatBlocks.map((b, i) => (
                      <div
                        key={`cb-${b.blockerId}-${b.blockedId}-${i}`}
                        className="p-3 rounded-xl bg-obsidian-900 border border-white/5 text-xs space-y-1"
                      >
                        <div className="text-gray-200">
                          <strong>{b.blockerName || `User #${b.blockerId}`}</strong>{' '}
                          <span className="text-rose-400 font-mono">blocked</span>{' '}
                          <strong>{b.blockedName || `User #${b.blockedId}`}</strong>
                        </div>
                        <div className="text-[11px] font-mono text-gray-500 flex flex-wrap gap-x-3">
                          {b.blockedEmail && <span>{b.blockedEmail}</span>}
                          <span>{formatSafeDate(b.createdAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-5 rounded-2xl bg-obsidian-850 border border-white/10 space-y-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  <span>Guardian Blocks ({blocks.guardianBlocks.length})</span>
                </h2>
                {loadError ? (
                  <p className="text-xs font-mono text-red-300/80">Unable to load guardian blocks.</p>
                ) : blocks.guardianBlocks.length === 0 ? (
                  <p className="text-xs font-mono text-gray-500">No guardian blocks recorded.</p>
                ) : (
                  <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                    {blocks.guardianBlocks.map((b) => (
                      <div
                        key={`gb-${b.id}`}
                        className="p-3 rounded-xl bg-obsidian-900 border border-white/5 text-xs space-y-1"
                      >
                        <div className="text-gray-200">
                          <strong>{b.blockerName || `User #${b.blockerId}`}</strong>{' '}
                          <span className="text-amber-400 font-mono">blocked</span>{' '}
                          <strong>{b.blockedName || `User #${b.blockedId}`}</strong>
                        </div>
                        {b.reason && (
                          <div className="text-gray-400 italic">{b.reason}</div>
                        )}
                        <div className="text-[11px] font-mono text-gray-500 flex flex-wrap gap-x-3">
                          {b.blockedEmail && <span>{b.blockedEmail}</span>}
                          <span>{formatSafeDate(b.createdAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
      <div className="space-y-4">
        {isLoading && flags.length === 0 ? (
          <div className="p-12 rounded-2xl bg-obsidian-850 border border-white/10 text-center text-gray-400 font-mono text-xs">
            <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-400" />
            Loading flagged accounts queue...
          </div>
        ) : loadError ? null : flags.length === 0 ? (
          <div className="p-12 rounded-2xl bg-obsidian-850 border border-white/10 text-center text-gray-400 font-mono text-xs space-y-2">
            <FileWarning className="w-6 h-6 mx-auto text-gray-500" />
            <div>
              No {statusFilter === 'all' ? '' : `${statusFilter} `}flagged accounts in queue.
            </div>
          </div>
        ) : (
          flags.map((flag) => {
            const isBusy = reviewingId === flag.id;
            const isActive = flag.flaggedUserIsActive ?? true;

            return (
              <div
                key={`flag-${flag.id}`}
                className="p-5 rounded-2xl bg-obsidian-850 border border-white/10 shadow-xl space-y-4 hover:border-white/20 transition-colors"
              >
                {/* Card Top Row */}
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-white">
                        {flag.flaggedUserName || `User #${flag.flaggedUserId}`}
                      </span>
                      {flag.flaggedUserRole && (
                        <Badge variant={getRoleBadgeVariant(flag.flaggedUserRole)} size="sm">
                          {flag.flaggedUserRole}
                        </Badge>
                      )}
                      {flag.flaggedUserIsActive !== undefined && (
                        <Badge variant={isActive ? 'success' : 'danger'} size="sm">
                          {isActive ? 'ACTIVE' : 'SUSPENDED'}
                        </Badge>
                      )}
                      <Badge variant="danger" size="sm">
                        {flag.flaggedUserOpenFlagsCount} open{' '}
                        {flag.flaggedUserOpenFlagsCount === 1 ? 'flag' : 'flags'}
                      </Badge>
                    </div>

                    <div className="text-xs font-mono text-gray-400 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span>{flag.flaggedUserEmail || `ID: ${flag.flaggedUserId}`}</span>
                      <span>
                        Flagged by:{' '}
                        <strong className="text-gray-200">
                          {flag.flaggedByName ||
                            flag.flaggedByEmail ||
                            (flag.flaggedByUserId ? `User #${flag.flaggedByUserId}` : 'Staff')}
                        </strong>
                      </span>
                      {flag.createdAt && (
                        <span>
                          {formatSafeDate(flag.createdAt, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant={getStatusBadgeVariant(flag.status)} size="sm">
                      {flag.status}
                    </Badge>
                  </div>
                </div>

                {/* Reason */}
                <div className="p-3.5 rounded-xl bg-obsidian-900 border border-white/5 text-xs text-gray-200 leading-relaxed whitespace-pre-wrap">
                  {flag.reason}
                </div>

                {/* Reported Chat Message Context (PUB-3) */}
                {flag.reportedMessage && (
                  <div className="p-3.5 rounded-xl bg-indigo-950/35 border border-indigo-500/30 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-indigo-300 uppercase">
                        <MessageSquareWarning className="w-3.5 h-3.5" />
                        <span>
                          Reported {flag.reportedMessage.threadKind} {flag.reportedMessage.kind} message #{flag.reportedMessage.id}
                        </span>
                      </span>
                      <span className="text-[10px] font-mono text-gray-400">
                        {formatSafeDate(flag.reportedMessage.createdAt, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>
                    {flag.reportedMessage.deleted ? (
                      <p className="text-gray-400 italic">Message was deleted by the sender.</p>
                    ) : flag.reportedMessage.body ? (
                      <p className="text-gray-100 whitespace-pre-wrap break-words">
                        {flag.reportedMessage.body}
                      </p>
                    ) : flag.reportedMessage.hasMedia ? (
                      <p className="text-indigo-200 font-mono text-[11px]">
                        Contains {flag.reportedMessage.kind} attachment
                        {flag.reportedMessage.mediaSeconds != null
                          ? ` (${flag.reportedMessage.mediaSeconds}s)`
                          : ''}
                        .
                      </p>
                    ) : (
                      <p className="text-gray-400 italic">No text content.</p>
                    )}
                  </div>
                )}

                {/* Evidence Reports */}
                {flag.evidenceReportIds.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[11px] text-gray-400 uppercase tracking-wider">
                      Evidence Reports:
                    </span>
                    {flag.evidenceReportIds.map((reportId) => (
                      <Link
                        key={`flag-${flag.id}-rep-${reportId}`}
                        to={`/hazards?search=${encodeURIComponent(String(reportId))}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600/15 hover:bg-indigo-600/25 border border-indigo-500/30 text-indigo-300 font-mono text-[11px] transition-colors"
                      >
                        <span>Report #{reportId}</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    ))}
                  </div>
                )}

                {/* Reviewed Metadata + Actions */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-white/5">
                  <div className="text-[11px] font-mono text-gray-400">
                    {flag.status !== 'open' && (flag.reviewedByName || flag.reviewedAt) ? (
                      <span>
                        Reviewed
                        {flag.reviewedByName ? ` by ${flag.reviewedByName}` : ''}
                        {flag.reviewedAt
                          ? ` on ${formatSafeDate(flag.reviewedAt, {
                              dateStyle: 'medium',
                              timeStyle: 'short',
                            })}`
                          : ''}
                      </span>
                    ) : (
                      <Link
                        to={
                          flag.flaggedUserEmail
                            ? `/users?search=${encodeURIComponent(flag.flaggedUserEmail)}`
                            : '/users'
                        }
                        className="text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1"
                      >
                        <span>Manage account suspension in User Directory</span>
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    )}
                  </div>

                  {flag.status === 'open' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleReview(flag, 'dismissed')}
                        disabled={isBusy}
                        className="px-3 py-1.5 rounded-xl bg-obsidian-700 hover:bg-obsidian-600 text-gray-200 text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Dismiss</span>
                      </button>
                      <button
                        onClick={() => handleReview(flag, 'actioned')}
                        disabled={isBusy}
                        className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {isBusy ? (
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Mark Actioned</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
      )}
    </div>
  );
};

export default FlaggedAccountsPage;
