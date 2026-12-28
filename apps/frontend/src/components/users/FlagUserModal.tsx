import React, { useState, useEffect } from 'react';
import { Modal } from '../common/Modal';
import { User } from '@safora/shared-types';
import { Flag, AlertTriangle, RefreshCw } from 'lucide-react';

interface FlagUserModalProps {
  user: User | null;
  onClose: () => void;
  onSubmit: (payload: {
    flaggedUserId: string | number;
    reason: string;
    evidenceReportIds?: Array<string | number>;
  }) => Promise<void>;
  isSubmitting: boolean;
}

const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 1000;

export const FlagUserModal: React.FC<FlagUserModalProps> = ({
  user,
  onClose,
  onSubmit,
  isSubmitting,
}) => {
  const [reason, setReason] = useState('');
  const [evidenceInput, setEvidenceInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setReason('');
      setEvidenceInput('');
      setError(null);
    }
  }, [user]);

  if (!user) return null;

  const parseEvidenceIds = (raw: string): { ids: Array<string | number>; invalid: string[] } => {
    const tokens = raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const ids: Array<string | number> = [];
    const invalid: string[] = [];

    for (const token of tokens) {
      if (/^\d+$/.test(token)) {
        const num = Number(token);
        if (Number.isSafeInteger(num) && num > 0) {
          ids.push(num);
        } else {
          invalid.push(token);
        }
      } else {
        invalid.push(token);
      }
    }

    return { ids: Array.from(new Set(ids)), invalid };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_REASON_LENGTH) {
      setError(`Please provide a clear reason (at least ${MIN_REASON_LENGTH} characters).`);
      return;
    }
    if (trimmedReason.length > MAX_REASON_LENGTH) {
      setError(`Reason must be ${MAX_REASON_LENGTH} characters or fewer.`);
      return;
    }

    const { ids, invalid } = parseEvidenceIds(evidenceInput);
    if (invalid.length > 0) {
      setError(`Invalid report ID format: ${invalid.join(', ')}. Use comma-separated IDs.`);
      return;
    }

    try {
      await onSubmit({
        flaggedUserId: user.id,
        reason: trimmedReason,
        ...(ids.length > 0 ? { evidenceReportIds: ids } : {}),
      });
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.response?.data?.error ||
          err?.message ||
          'Failed to submit abuse flag.'
      );
    }
  };

  return (
    <Modal
      isOpen={Boolean(user)}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      title={`Flag Account: ${user.name}`}
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {/* Notice Banner */}
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-950/50 border border-amber-500/30 text-amber-200 text-xs leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Flagging notifies an administrator — it does not suspend the account automatically.
          </span>
        </div>

        {/* Target User Summary */}
        <div className="p-3 rounded-xl bg-obsidian-900 border border-white/5 flex items-center justify-between gap-3 text-xs">
          <div className="min-w-0">
            <span className="font-bold text-white block truncate">{user.name}</span>
            <span className="font-mono text-[11px] text-gray-400 block truncate">
              {user.email}
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase bg-obsidian-800 border border-white/10 text-gray-300 shrink-0">
            {user.role || 'user'}
          </span>
        </div>

        {/* Reason */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="abuse-flag-reason"
              className="text-xs font-mono font-medium text-gray-300"
            >
              Reason for Flagging <span className="text-red-400">*</span>
            </label>
            <span
              className={`text-[10px] font-mono ${
                reason.trim().length > MAX_REASON_LENGTH
                  ? 'text-red-400'
                  : reason.trim().length >= MIN_REASON_LENGTH
                  ? 'text-emerald-400'
                  : 'text-gray-500'
              }`}
            >
              {reason.trim().length}/{MAX_REASON_LENGTH}
            </span>
          </div>
          <textarea
            id="abuse-flag-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            minLength={MIN_REASON_LENGTH}
            maxLength={MAX_REASON_LENGTH}
            rows={4}
            placeholder="Describe suspected abuse, spam reports, harassment, or policy violations..."
            className="w-full p-3 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-amber-500 resize-none"
          />
          <p className="text-[10px] text-gray-500 font-mono mt-1">
            Minimum {MIN_REASON_LENGTH} characters, maximum {MAX_REASON_LENGTH} characters.
          </p>
        </div>

        {/* Optional Evidence Report IDs */}
        <div>
          <label
            htmlFor="abuse-flag-evidence"
            className="block text-xs font-mono font-medium text-gray-300 mb-1.5"
          >
            Evidence Report IDs <span className="text-gray-500">(optional)</span>
          </label>
          <input
            id="abuse-flag-evidence"
            type="text"
            value={evidenceInput}
            onChange={(e) => setEvidenceInput(e.target.value)}
            placeholder="e.g. 104, 108, 112"
            className="w-full px-3 py-2 bg-obsidian-900 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 font-mono"
          />
          <p className="text-[10px] text-gray-500 font-mono mt-1">
            Comma-separated hazard report IDs linked to this concern.
          </p>
        </div>

        {/* Inline Error */}
        {error && (
          <div className="p-2.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-300 text-xs font-mono">
            {error}
          </div>
        )}

        {/* Actions */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-3.5 py-2 rounded-xl bg-obsidian-700 hover:bg-obsidian-600 text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-2"
          >
            {isSubmitting ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Flag className="w-3.5 h-3.5" />
            )}
            <span>{isSubmitting ? 'Submitting...' : 'Submit Flag'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default FlagUserModal;
