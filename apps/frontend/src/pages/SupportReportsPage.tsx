import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatSafeDate } from '../utils/coord';
import {
  RefreshCw,
  CheckCircle2,
  XCircle,
  Bug,
  Clock,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';

interface SupportReport {
  id: number;
  userId: number | null;
  userName: string | null;
  userEmail: string | null;
  category: string;
  subject: string;
  description: string;
  deviceInfo: string | null;
  appVersion: string | null;
  status: 'open' | 'in_progress' | 'resolved' | 'dismissed';
  adminNote: string | null;
  createdAt: string;
}

const STATUS_BADGE: Record<SupportReport['status'], string> = {
  open: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  in_progress: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  resolved: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  dismissed: 'bg-slate-600/30 text-slate-300 border-slate-500/40',
};

const ADMIN_NOTE_STYLE: Record<SupportReport['status'], string> = {
  open: 'text-amber-200 bg-amber-950/30 border-amber-500/30',
  in_progress: 'text-indigo-200 bg-indigo-950/30 border-indigo-500/30',
  resolved: 'text-emerald-200 bg-emerald-950/30 border-emerald-500/30',
  dismissed: 'text-slate-300 bg-obsidian-800/80 border-slate-500/30',
};

export const SupportReportsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [reports, setReports] = useState<SupportReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const reqSeqRef = useRef(0);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showSuccess = (message: string) => {
    setSuccessMessage(message);
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = setTimeout(() => {
      setSuccessMessage((curr) => (curr === message ? null : curr));
      successTimerRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (successTimerRef.current) {
        clearTimeout(successTimerRef.current);
        successTimerRef.current = null;
      }
    };
  }, []);

  const load = async (silent = false) => {
    const seq = ++reqSeqRef.current;
    if (!silent) setLoading(true);
    setError(null);
    try {
      const url = statusFilter
        ? `/support?status=${encodeURIComponent(statusFilter)}`
        : '/support';
      const res = await apiClient.get(url);
      if (seq === reqSeqRef.current) {
        setReports(res.data?.reports || []);
      }
    } catch (err: any) {
      if (seq === reqSeqRef.current) {
        setError(err?.response?.data?.message || 'Failed to load support reports.');
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setError(null);
    load(false);
  }, [statusFilter]);

  const updateStatus = async (id: number, status: SupportReport['status']) => {
    if (updatingId !== null) return;
    setUpdatingId(id);
    setError(null);
    try {
      const noteText = notes[id]?.trim();
      const res = await apiClient.patch(`/support/${id}`, {
        status,
        ...(noteText ? { adminNote: noteText } : {}),
      });
      const updatedFromServer: Partial<SupportReport> | undefined = res.data?.report;

      setReports((prev) => {
        const nextStatus = updatedFromServer?.status ?? status;
        if (statusFilter && nextStatus !== statusFilter) {
          return prev.filter((item) => item.id !== id);
        }
        return prev.map((item) => {
          if (item.id !== id) return item;
          return {
            ...item,
            ...(updatedFromServer || {}),
            status: nextStatus,
            adminNote:
              updatedFromServer && 'adminNote' in updatedFromServer
                ? updatedFromServer.adminNote ?? null
                : noteText
                ? noteText
                : item.adminNote,
            // Preserve joined user fields since PATCH RETURNING omits users join
            userName: updatedFromServer?.userName ?? item.userName,
            userEmail: updatedFromServer?.userEmail ?? item.userEmail,
          };
        });
      });

      setNotes((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });

      const readableStatus = status.replace('_', ' ');
      const removedNote =
        statusFilter && (updatedFromServer?.status ?? status) !== statusFilter
          ? ` (removed from "${statusFilter.replace('_', ' ')}" view)`
          : '';
      showSuccess(`Report #${id} marked as ${readableStatus}.${removedNote}`);
      window.dispatchEvent(new CustomEvent('safora:support-reports-updated'));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update report.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Bug className="w-5 h-5 text-indigo-400" /> Support &amp; Problem Reports
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-1">
            User-submitted bug reports, map feedback, and safety suggestions (PUB-5).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => {
              setError(null);
              setStatusFilter(e.target.value);
            }}
            className="bg-obsidian-900 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-indigo-500"
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <button
            onClick={() => {
              setError(null);
              load(false);
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-xs text-gray-200 font-semibold transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {successMessage && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-200 font-mono flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 break-words">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {successMessage}
          </span>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-emerald-300/80 hover:text-emerald-200 shrink-0"
            aria-label="Dismiss success message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-xs text-red-200 font-mono flex items-center justify-between gap-3 break-words"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-red-300/80 hover:text-red-200 shrink-0"
            aria-label="Dismiss error message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="text-xs text-gray-400 font-mono py-10 text-center">
          Loading reports…
        </div>
      ) : !error && reports.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-obsidian-850 p-10 text-center text-sm text-gray-400">
          No support reports found.
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <div
              key={r.id}
              className="rounded-2xl border border-white/10 bg-obsidian-850 p-4 space-y-2.5 min-w-0 shadow-xl"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white break-words">
                      #{r.id} {r.subject}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold uppercase border ${STATUS_BADGE[r.status]}`}
                    >
                      {r.status.replace('_', ' ')}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-medium uppercase bg-obsidian-800 text-gray-300 border border-white/10">
                      {r.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-400 font-mono flex flex-wrap items-center gap-x-3 gap-y-1 break-all">
                    <span>
                      {r.userName || 'Deleted user'}
                      {r.userEmail ? ` (${r.userEmail})` : ''}
                    </span>
                    {r.deviceInfo && <span>{r.deviceInfo}</span>}
                    {r.appVersion && <span>v{r.appVersion}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {formatSafeDate(r.createdAt)}
                    </span>
                  </p>
                </div>
              </div>

              <p className="text-xs text-gray-200 whitespace-pre-wrap break-words">
                {r.description}
              </p>

              {r.adminNote && (
                <div
                  className={`text-[11px] border rounded-xl px-3 py-1.5 break-words ${ADMIN_NOTE_STYLE[r.status]}`}
                >
                  Admin note: {r.adminNote}
                </div>
              )}

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Optional admin note…"
                    maxLength={1000}
                    value={notes[r.id] ?? ''}
                    onChange={(e) =>
                      setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                    }
                    className="flex-1 min-w-[180px] bg-obsidian-900 border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-gray-200 placeholder:text-gray-500 focus:outline-none focus:border-indigo-500"
                  />
                  {r.status === 'open' && (
                    <button
                      disabled={updatingId !== null}
                      onClick={() => updateStatus(r.id, 'in_progress')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600/90 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                    >
                      <Loader2
                        className={`w-3.5 h-3.5 ${
                          updatingId === r.id ? 'animate-spin' : ''
                        }`}
                      />
                      In Progress
                    </button>
                  )}
                  {(r.status === 'resolved' || r.status === 'dismissed') && (
                    <button
                      disabled={updatingId !== null}
                      onClick={() => updateStatus(r.id, 'open')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-600/80 hover:bg-amber-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reopen
                    </button>
                  )}
                  <button
                    disabled={updatingId !== null || r.status === 'resolved'}
                    onClick={() => updateStatus(r.id, 'resolved')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
                  </button>
                  <button
                    disabled={updatingId !== null || r.status === 'dismissed'}
                    onClick={() => updateStatus(r.id, 'dismissed')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-obsidian-700 hover:bg-obsidian-600 border border-white/10 text-gray-200 text-xs font-medium disabled:opacity-50 transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Dismiss
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default SupportReportsPage;
