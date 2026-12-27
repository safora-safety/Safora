import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { userService, UserStats } from '../services/userService';
import { abuseFlagService, AbuseFlag } from '../services/abuseFlagService';
import { useAuth } from '../context/AuthContext';
import { User, UserRole } from '@safora/shared-types';
import { StatCard } from '../components/common/StatCard';
import { UserTable } from '../components/users/UserTable';
import { UserDetailsModal } from '../components/users/UserDetailsModal';
import { UserRoleModal } from '../components/users/UserRoleModal';
import { CreateUserModal } from '../components/users/CreateUserModal';
import { FlagUserModal } from '../components/users/FlagUserModal';
import {
  Users,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  Flag,
  X,
} from 'lucide-react';

export const UsersPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const isAdmin = currentUser?.role === 'admin';
  const canFlagUsers = currentUser?.role === 'admin' || currentUser?.role === 'moderator';

  const [users, setUsers] = useState<User[]>([]);
  const [stats, setStats] = useState<UserStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [actionLoadingId, setActionLoadingId] = useState<string | number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalUsers, setTotalUsers] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  // Modals state
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [roleModalUser, setRoleModalUser] = useState<User | null>(null);
  const [newSelectedRole, setNewSelectedRole] = useState<UserRole>('user');
  const [flagModalUser, setFlagModalUser] = useState<User | null>(null);
  const [flagSubmitting, setFlagSubmitting] = useState(false);
  const [showMyFlags, setShowMyFlags] = useState(false);
  const [myFlags, setMyFlags] = useState<AbuseFlag[]>([]);
  const [myFlagsLoading, setMyFlagsLoading] = useState(false);
  const [myFlagsError, setMyFlagsError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!showMyFlags) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowMyFlags(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showMyFlags]);

  // Create User state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    role: 'user' as UserRole,
  });
  const [createLoading, setCreateLoading] = useState(false);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const usersReqSeqRef = useRef(0);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message: msg });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const debouncedSearchRef = useRef(debouncedSearch);
  debouncedSearchRef.current = debouncedSearch;

  useEffect(() => {
    const handle = setTimeout(() => {
      const trimmed = searchQuery.trim();
      if (trimmed !== debouncedSearchRef.current) {
        setDebouncedSearch(trimmed);
        setCurrentPage(1);
      }
    }, 300);
    return () => clearTimeout(handle);
  }, [searchQuery]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.name || !createForm.email || !createForm.password) {
      showToast('Name, Email, and Password are required', 'error');
      return;
    }
    if (createForm.password.length < 8) {
      showToast('Password must be at least 8 characters', 'error');
      return;
    }
    setCreateLoading(true);
    try {
      await userService.createUser(createForm);
      showToast(`User ${createForm.name} registered successfully!`);
      setShowCreateModal(false);
      setCreateForm({ name: '', email: '', phone: '', password: '', role: 'user' });
      loadData();
    } catch (err: any) {
      if (err?.userCreated) {
        setShowCreateModal(false);
        setCreateForm({ name: '', email: '', phone: '', password: '', role: 'user' });
        loadData();
        showToast(err.message);
      } else {
        showToast(err.response?.data?.message || err.message || 'Failed to create user', 'error');
      }
    } finally {
      setCreateLoading(false);
    }
  };

  const loadData = useCallback(async () => {
    const seq = ++usersReqSeqRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const [usersRes, statsRes] = await Promise.allSettled([
        userService.getUsers({
          search: debouncedSearch || undefined,
          role: roleFilter !== 'all' ? roleFilter : undefined,
          page: currentPage,
          limit: pageSize,
        }),
        userService.getUserStats(),
      ]);

      if (seq !== usersReqSeqRef.current) return;

      const failures: string[] = [];
      if (usersRes.status === 'fulfilled') {
        const data = usersRes.value;
        const fetchedUsers = Array.isArray(data) ? data : data.users || [];
        setUsers(fetchedUsers);
        setTotalUsers(data.total ?? fetchedUsers.length);
        setTotalPages(data.totalPages ?? (Math.ceil(fetchedUsers.length / pageSize) || 1));
      } else {
        failures.push('user directory');
      }

      if (statsRes.status === 'fulfilled') {
        setStats(statsRes.value);
      } else {
        setStats(null);
        failures.push('user statistics');
      }

      if (failures.length > 0) {
        setLoadError(`Unable to load ${failures.join(' and ')} from the backend API.`);
      }
    } catch (err) {
      if (seq !== usersReqSeqRef.current) return;
      console.error('Failed to load user management data:', err);
      setLoadError('Failed to retrieve user data');
    } finally {
      if (seq === usersReqSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [debouncedSearch, roleFilter, currentPage, pageSize]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleUpdateRole = async () => {
    if (!roleModalUser) return;
    setActionLoadingId(roleModalUser.id);
    try {
      await userService.updateUserRole(roleModalUser.id, newSelectedRole);
      setUsers((prev) =>
        prev.map((u) => (u.id === roleModalUser.id ? { ...u, role: newSelectedRole } : u))
      );
      showToast(`User role updated to ${newSelectedRole.toUpperCase()}`);
      setRoleModalUser(null);
      userService.getUserStats().then(setStats).catch(() => {});
    } catch (err: any) {
      showToast(err.response?.data?.message || 'Failed to update user role', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleToggleStatus = async (user: User) => {
    const isCurrentlyActive = user.isActive ?? true;
    const nextStatus = !isCurrentlyActive;
    setActionLoadingId(user.id);
    try {
      await userService.updateUserStatus(user.id, nextStatus);
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, isActive: nextStatus } : u))
      );
      showToast(`Account ${nextStatus ? 'reactivated' : 'suspended'} successfully`);
    } catch (err: any) {
      showToast(err.response?.data?.message || 'Failed to update account status', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const loadMyFlags = useCallback(async () => {
    setMyFlagsLoading(true);
    setMyFlagsError(null);
    try {
      const res = await abuseFlagService.getMyAbuseFlags();
      setMyFlags(res.flags);
    } catch {
      setMyFlagsError('Unable to load your submitted flags right now.');
    } finally {
      setMyFlagsLoading(false);
    }
  }, []);

  const handleFlagUser = async (payload: {
    flaggedUserId: string | number;
    reason: string;
    evidenceReportIds?: Array<string | number>;
  }) => {
    setFlagSubmitting(true);
    try {
      await abuseFlagService.createAbuseFlag(payload);
      window.dispatchEvent(new CustomEvent('safora:abuse-flags-updated'));
      if (showMyFlags) loadMyFlags();
      showToast(
        'Flag submitted for administrator review. No account was suspended automatically.',
        'success'
      );
      setFlagModalUser(null);
    } catch (err: any) {
      showToast(
        err?.response?.data?.message || err?.message || 'Failed to submit abuse flag',
        'error'
      );
      throw err;
    } finally {
      setFlagSubmitting(false);
    }
  };

  const getRoleBadgeVariant = (role?: UserRole) => {
    switch (role) {
      case 'admin':
        return 'purple' as const;
      case 'moderator':
        return 'info' as const;
      default:
        return 'neutral' as const;
    }
  };

  return (
    <div className="p-6 space-y-6">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed top-20 right-6 z-[10100] flex items-center gap-2.5 px-4 py-3 rounded-xl border text-xs font-mono shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-4 ${
            toast.type === 'error'
              ? 'bg-red-950/90 border-red-500/50 text-red-200'
              : 'bg-indigo-950/90 border-indigo-500/50 text-indigo-200'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-indigo-400 shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white tracking-tight">
            User Directory & Access Control
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            Manage authenticated mobile community members, assign field moderators, and configure roles
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canFlagUsers && !isAdmin && (
            <button
              onClick={() => {
                setShowMyFlags(true);
                loadMyFlags();
              }}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 font-semibold text-xs transition-colors"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>My Submitted Flags</span>
            </button>
          )}

          {isAdmin && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors shadow-lg shadow-indigo-950/40"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add Staff / Citizen</span>
            </button>
          )}

          <button
            onClick={loadData}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-gray-300 font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Directory</span>
          </button>
        </div>
      </div>

      {/* Moderator Read-Only & Privacy Notice */}
      {!isAdmin && canFlagUsers && (
        <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-amber-200 text-xs font-mono flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Moderator view: member email addresses and phone numbers are masked for privacy. Use{' '}
            <strong className="text-amber-300">Flag</strong> to escalate suspicious accounts to an administrator.
          </span>
        </div>
      )}

      {/* Error Banner */}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span>{loadError}</span>
          <button
            onClick={loadData}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* KPI Stats — Click to Filter Table */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Total Registered Users"
          value={stats?.total ?? '—'}
          subtitle={roleFilter === 'all' ? 'Active filter (All users)' : 'Click to show all'}
          icon={<Users className="w-5 h-5 text-indigo-400" />}
          color="indigo"
          onClick={() => {
            setRoleFilter('all');
            setCurrentPage(1);
          }}
        />
        <StatCard
          title="Security Administrators"
          value={stats?.admins ?? '—'}
          subtitle={roleFilter === 'admin' ? 'Active filter (Admins)' : 'Click to filter admins'}
          icon={<ShieldAlert className="w-5 h-5 text-red-400" />}
          color="red"
          onClick={() => {
            setRoleFilter('admin');
            setCurrentPage(1);
          }}
        />
        <StatCard
          title="Field Moderators"
          value={stats?.moderators ?? '—'}
          subtitle={roleFilter === 'moderator' ? 'Active filter (Moderators)' : 'Click to filter moderators'}
          icon={<ShieldCheck className="w-5 h-5 text-amber-400" />}
          color="amber"
          onClick={() => {
            setRoleFilter('moderator');
            setCurrentPage(1);
          }}
        />
        <StatCard
          title="Standard Users"
          value={stats?.users ?? '—'}
          subtitle={roleFilter === 'user' ? 'Active filter (Users)' : 'Click to filter standard users'}
          icon={<UserCheck className="w-5 h-5 text-emerald-400" />}
          color="emerald"
          onClick={() => {
            setRoleFilter('user');
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Control Bar: Search & Role Filters */}
      <div className="p-4 rounded-2xl bg-obsidian-850 border border-white/10 flex flex-col md:flex-row items-center justify-between gap-4 shadow-xl">
        <div className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
            }}
            placeholder={
              isAdmin
                ? 'Search by name, email, or phone...'
                : 'Search by member name...'
            }
            className="w-full pl-10 pr-4 py-2 bg-obsidian-900/90 border border-white/10 rounded-xl text-xs text-white placeholder-gray-500 focus:outline-none focus:border-indigo-500 transition-colors font-mono"
          />
        </div>

        {/* Role Filter Tabs */}
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-obsidian-900 border border-white/5 w-full md:w-auto overflow-x-auto">
          {[
            { id: 'all', label: 'All Users' },
            { id: 'admin', label: 'Admins' },
            { id: 'moderator', label: 'Moderators' },
            { id: 'user', label: 'Members' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => {
                setRoleFilter(tab.id);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                roleFilter === tab.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-gray-400 hover:text-white hover:bg-obsidian-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Users Table */}
      <UserTable
        users={users}
        isLoading={isLoading}
        actionLoadingId={actionLoadingId}
        canManageUsers={isAdmin}
        canFlagUsers={canFlagUsers}
        currentUserId={currentUser?.id}
        onViewUser={(user) => setSelectedUser(user)}
        onOpenRoleModal={(user) => {
          setRoleModalUser(user);
          setNewSelectedRole(user.role || 'user');
        }}
        onToggleStatus={handleToggleStatus}
        onFlagUser={(user) => setFlagModalUser(user)}
        getRoleBadgeVariant={getRoleBadgeVariant}
        currentPage={currentPage}
        totalPages={totalPages}
        totalUsers={totalUsers}
        pageSize={pageSize}
        onPageChange={(p) => setCurrentPage(p)}
        onPageSizeChange={(lim) => {
          setPageSize(lim);
          setCurrentPage(1);
        }}
      />

      {/* User Details Dossier Modal */}
      <UserDetailsModal
        user={selectedUser}
        onClose={() => setSelectedUser(null)}
        getRoleBadgeVariant={getRoleBadgeVariant}
      />

      {/* Role Elevation Modal */}
      <UserRoleModal
        user={roleModalUser}
        onClose={() => setRoleModalUser(null)}
        selectedRole={newSelectedRole}
        onSelectRole={setNewSelectedRole}
        onSaveRole={handleUpdateRole}
        isLoading={Boolean(roleModalUser && actionLoadingId === roleModalUser.id)}
      />

      {/* Abuse Flag Modal (Moderators & Admins) */}
      <FlagUserModal
        user={flagModalUser}
        onClose={() => setFlagModalUser(null)}
        onSubmit={handleFlagUser}
        isSubmitting={flagSubmitting}
      />

      {/* Moderator "My Submitted Flags" Drawer */}
      {showMyFlags &&
        createPortal(
          <div
            className="fixed inset-0 m-0 z-[10000] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
            onClick={() => setShowMyFlags(false)}
            role="dialog"
            aria-modal="true"
            aria-label="My Submitted Flags"
          >
          <div
            className="w-full max-w-2xl max-h-[82vh] flex flex-col rounded-2xl bg-obsidian-850 border border-white/10 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <div className="flex items-center gap-2.5">
                <Flag className="w-4 h-4 text-amber-400" />
                <div>
                  <h2 className="text-sm font-bold text-white">My Submitted Flags</h2>
                  <p className="text-[11px] font-mono text-gray-400">
                    Read-only status of accounts you escalated to administrators
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMyFlags(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/5"
                aria-label="Close my flags modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {myFlagsLoading ? (
                <p className="text-xs font-mono text-gray-400 text-center py-8">
                  Loading submitted flags...
                </p>
              ) : myFlagsError ? (
                <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs font-mono">
                  {myFlagsError}
                </div>
              ) : myFlags.length === 0 ? (
                <p className="text-xs font-mono text-gray-400 text-center py-8">
                  You have not submitted any abuse flags yet.
                </p>
              ) : (
                myFlags.map((flag) => (
                  <div
                    key={flag.id}
                    className="p-3.5 rounded-xl bg-obsidian-900 border border-white/10 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">
                        {flag.flaggedUserName || `User #${flag.flaggedUserId}`}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase border ${
                          flag.status === 'actioned'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : flag.status === 'dismissed'
                            ? 'bg-gray-500/15 text-gray-300 border-gray-500/40'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        }`}
                      >
                        {flag.status}
                      </span>
                    </div>
                    <p className="text-xs text-gray-300">{flag.reason}</p>
                    <div className="flex items-center justify-between text-[10px] font-mono text-gray-500">
                      <span>
                        Submitted{' '}
                        {flag.createdAt
                          ? new Date(flag.createdAt).toLocaleString('en-IN')
                          : '—'}
                      </span>
                      {flag.reviewedAt && (
                        <span>
                          Reviewed {new Date(flag.reviewedAt).toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Add New Citizen / Staff Modal */}
      <CreateUserModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreateUser}
        form={createForm}
        onChangeForm={setCreateForm}
        isLoading={createLoading}
      />
    </div>
  );
};

export default UsersPage;
