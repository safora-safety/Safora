import React from 'react';
import { Modal } from '../common/Modal';
import { Badge, BadgeVariant } from '../common/Badge';
import { UserAvatar } from '../common/UserAvatar';
import { User, UserRole } from '@safora/shared-types';
import { formatSafeDate } from '../../utils/coord';
import {
  Phone,
  HeartPulse,
  Calendar,
  ShieldCheck,
  UserCheck,
  Check,
  AlertTriangle,
  Clock,
} from 'lucide-react';

type DirectoryUser = User & {
  avatarUrl?: string | null;
  avatar_url?: string | null;
  deletionStatus?: string | null;
  deletion_status?: string | null;
  deletionScheduledFor?: string | null;
  deletion_scheduled_for?: string | null;
};

interface UserDetailsModalProps {
  user: DirectoryUser | null;
  onClose: () => void;
  getRoleBadgeVariant: (role?: UserRole) => BadgeVariant;
}

export const UserDetailsModal: React.FC<UserDetailsModalProps> = ({
  user,
  onClose,
  getRoleBadgeVariant,
}) => {
  if (!user) return null;

  const avatarUrl = user.avatarUrl ?? user.avatar_url ?? null;
  const deletionStatus = user.deletionStatus ?? user.deletion_status ?? null;
  const deletionScheduledFor = user.deletionScheduledFor ?? user.deletion_scheduled_for ?? null;
  const isDeletionPending = deletionStatus === 'pending_review';

  return (
    <Modal
      isOpen={Boolean(user)}
      onClose={onClose}
      title="Community Member Dossier"
      maxWidth="md"
    >
      <div className="space-y-4 font-mono text-xs">
        <div className="p-4 rounded-xl bg-obsidian-900 border border-white/5 space-y-3">
          <div className="flex items-center gap-3">
            <UserAvatar name={user.name} avatarUrl={avatarUrl} size="lg" />
            <div className="min-w-0">
              <h4 className="text-white text-sm font-bold truncate">{user.name}</h4>
              <span className="text-gray-400 text-[11px] block truncate">{user.email}</span>
              <div className="mt-1.5 flex items-center flex-wrap gap-2">
                <Badge variant={getRoleBadgeVariant(user.role)} size="sm">
                  {user.role || 'user'}
                </Badge>
                <Badge variant={user.isActive !== false ? 'success' : 'danger'} size="sm">
                  {user.isActive !== false ? 'ACTIVE' : 'SUSPENDED'}
                </Badge>
                {isDeletionPending && (
                  <Badge variant="warning" size="sm">
                    <Clock className="w-3 h-3" />
                    <span>Deletion Pending</span>
                  </Badge>
                )}
              </div>
            </div>
          </div>
        </div>

        {isDeletionPending && (
          <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/35 flex items-start gap-2.5 text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold text-[11px] uppercase tracking-wider text-amber-300">
                Account Deletion Request Pending Review
              </div>
              <div className="text-[11px] text-amber-200/80">
                {deletionScheduledFor
                  ? `Scheduled permanent deletion: ${formatSafeDate(deletionScheduledFor, {
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}`
                  : 'Scheduled deletion date awaiting confirmation. Review in Safety Operations Console.'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5">
          <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
            <span className="text-gray-400 flex items-center gap-2">
              <Phone className="w-3.5 h-3.5 text-indigo-400" /> Phone:
            </span>
            <span className="text-white">{user.phone || 'Not recorded'}</span>
          </div>

          <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
            <span className="text-gray-400 flex items-center gap-2">
              <HeartPulse className="w-3.5 h-3.5 text-emerald-400" /> Medical Card:
            </span>
            <span className="text-gray-300 text-[11px] font-mono">
              Encrypted — active SOS view only (audit-logged)
            </span>
          </div>

          <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
            <span className="text-gray-400 flex items-center gap-2">
              <Calendar className="w-3.5 h-3.5 text-cyan-400" /> Registered Since:
            </span>
            <span className="text-white">
              {formatSafeDate(user.createdAt)}
            </span>
          </div>

          <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
            <span className="text-gray-400 flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Safety Terms & Privacy:
            </span>
            {user.termsAcceptedAt || user.terms_accepted_at ? (
              <span className="text-emerald-400 font-mono text-[11px] font-bold flex items-center gap-1">
                <Check className="w-3.5 h-3.5 inline text-emerald-400" />
                <span>
                  Signed ({formatSafeDate(user.termsAcceptedAt || user.terms_accepted_at, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })})
                </span>
              </span>
            ) : (
              <span className="text-amber-400 font-mono text-[11px] font-bold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 inline text-amber-400" />
                <span>Pending / Not Signed</span>
              </span>
            )}
          </div>

          {(user.ageConfirmed18Plus || user.age_confirmed_18_plus) ? (
            <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
              <span className="text-gray-400 flex items-center gap-2">
                <UserCheck className="w-3.5 h-3.5 text-indigo-400" /> Age Policy (18+):
              </span>
              <span className="text-emerald-400 font-mono text-[11px] font-bold">
                Confirmed 18+
              </span>
            </div>
          ) : user.age != null ? (
            <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 flex items-center justify-between">
              <span className="text-gray-400 flex items-center gap-2">
                <UserCheck className="w-3.5 h-3.5 text-indigo-400" /> Legacy Age Notice:
              </span>
              <span className="text-gray-300 font-mono text-[11px]">
                Pending 18+ re-confirmation
              </span>
            </div>
          ) : null}
        </div>

        <div className="pt-2 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-obsidian-700 hover:bg-obsidian-600 text-white font-medium text-xs transition-colors"
          >
            Close Dossier
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default UserDetailsModal;
