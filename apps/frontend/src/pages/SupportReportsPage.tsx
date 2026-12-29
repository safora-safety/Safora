import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { formatSafeDate } from '../utils/coord';
import { RefreshCw, CheckCircle2, XCircle, Bug, Clock } from 'lucide-react';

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
  dismissed: 'bg-slate-700/40 text-slate-300 border-slate-600',
};

export const SupportReportsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [reports, setReports] = useState<SupportReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const reqSeqRef = useRef(0);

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
    load(false);
  }, [statusFilter]);

  const updateStatus = async (id: number, status: SupportReport['status']) => {
    if (updatingId !== null) return;
    setUpdatingId(id);
    setError(null);
    try {
      const noteText = notes[id]?.trim();
      await apiClient.patch(`/support/${id}`, {
        status,
        ...(noteText ? { adminNote: noteText } : {}),
      });
      setNotes((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await load(true);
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
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <Bug className="w-5 h-5 text-indigo-400" /> Support &amp; Problem Reports
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            User-submitted bug reports, map feedback, and safety suggestions (PUB-5).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-200"
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <button
            onClick={() => load(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-4 py-3 text-xs text-red-200 break-words">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-xs text-slate-400 py-10 text-center">Loading reports…</div>
      ) : !error && reports.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-10 text-center text-sm text-slate-400">
          No support reports found.
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-slate-800 bg-slate-900/80 p-4 space-y-2.5 min-w-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white break-words">
                      #{r.id} {r.subject}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase border ${STATUS_BADGE[r.status]}`}>
                      {r.status.replace('_', ' ')}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium uppercase bg-slate-800 text-slate-300 border border-slate-700">
                      {r.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 break-all">
                    <span>{r.userName || 'Deleted user'}{r.userEmail ? ` (${r.userEmail})` : ''}</span>
                    {r.deviceInfo && <span>{r.deviceInfo}</span>}
                    {r.appVersion && <span>v{r.appVersion}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" /> {formatSafeDate(r.createdAt)}
                    </span>
                  </p>
                </div>
              </div>

              <p className="text-xs text-slate-200 whitespace-pre-wrap break-words">{r.description}</p>

              {r.adminNote && (
                <div className="text-[11px] text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-lg px-3 py-1.5 break-words">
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
                    onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                    className="flex-1 min-w-[180px] bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                  />
                  <button
                    disabled={updatingId !== null || r.status === 'resolved'}
                    onClick={() => updateStatus(r.id, 'resolved')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
                  </button>
                  <button
                    disabled={updatingId !== null || r.status === 'dismissed'}
                    onClick={() => updateStatus(r.id, 'dismissed')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium disabled:opacity-50"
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
