import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { reportService } from '../services/reportService';
import { useAuth } from '../context/AuthContext';
import { HazardReport, HazardStatus } from '@safora/shared-types';
import { StatCard } from '../components/common/StatCard';
import { Modal } from '../components/common/Modal';
import { HazardFilters } from '../components/hazards/HazardFilters';
import { HazardTable } from '../components/hazards/HazardTable';
import { HazardResolutionModal } from '../components/hazards/HazardResolutionModal';
import { HazardDispatchModal } from '../components/hazards/HazardDispatchModal';
import { HazardAuditModal } from '../components/hazards/HazardAuditModal';
import { isValidCoord, formatSafeDate } from '../utils/coord';
import { toSafeHttpUrl } from '../utils/safeUrl';
import {
  AlertTriangle,
  CheckCircle,
  XCircle,
  Clock,
  ExternalLink,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  PlusCircle,
  MapPin,
  Calendar,
  Check,
  X,
} from 'lucide-react';

export const HazardsPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [searchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || 'all';
  const initialSearch = searchParams.get('search') || '';

  const [reports, setReports] = useState<HazardReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState(initialSearch);
  const [selectedCategory, setSelectedCategory] = useState<string>(initialCategory);
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [inspectedReport, setInspectedReport] = useState<HazardReport | null>(null);
  const [moderatingId, setModeratingId] = useState<string | number | null>(null);

  // Sync category & search filters when URL search params change (e.g. CommandPalette / FlaggedAccounts links)
  useEffect(() => {
    const paramCat = searchParams.get('category');
    const paramSearch = searchParams.get('search');
    setSelectedCategory(paramCat || 'all');
    setSearchTerm(paramSearch || '');
    setCurrentPage(1);
  }, [searchParams]);

  // Selection & Batch Action State
  const [selectedIds, setSelectedIds] = useState<Set<string | number>>(new Set());
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Table Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Resolution Notes Modal State
  const [resolveTarget, setResolveTarget] = useState<{
    id?: string | number;
    isBatch?: boolean;
    title?: string;
  } | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [rejectReasonPreset, setRejectReasonPreset] = useState<string>('');
  const [submittingResolution, setSubmittingResolution] = useState(false);

  // Manual Admin Hazard Pin Modal State
  const [showAddHazardModal, setShowAddHazardModal] = useState(false);
  const [newHazardTitle, setNewHazardTitle] = useState('');
  const [newHazardCategory, setNewHazardCategory] = useState('lighting');
  const [newHazardSeverity, setNewHazardSeverity] = useState(3);
  const [newHazardLat, setNewHazardLat] = useState('30.3165');
  const [newHazardLng, setNewHazardLng] = useState('78.0322');
  const [newHazardDesc, setNewHazardDesc] = useState('');
  const [submittingHazard, setSubmittingHazard] = useState(false);

  // Community Confirmations Audit Modal State
  const [auditTarget, setAuditTarget] = useState<HazardReport | null>(null);

  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimeoutRef.current = null;
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) {
        clearTimeout(toastTimeoutRef.current);
        toastTimeoutRef.current = null;
      }
    };
  }, []);

  const loadReports = async () => {
    const reqId = ++reqIdRef.current;
    setIsLoading(true);
    setLoadError(null);
    try {
      const { reports: data } = await reportService.getReportsPaginated(1, 1000);
      if (reqId !== reqIdRef.current) return;
      setReports(data);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      console.warn('Failed to load reports:', err);
      setLoadError('Unable to load hazard reports from the backend API. Please verify connectivity and retry.');
      showToast('Failed to load latest reports');
    } finally {
      if (reqId === reqIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    loadReports();
  }, []);

  // Compute live statistics for StatCards
  const totalCount = reports.length;
  const activeCount = reports.filter((r) => r.status === 'active').length;
  const resolvedCount = reports.filter((r) => r.status === 'resolved').length;
  const fakeCount = reports.filter((r) => r.status === 'fake').length;
  const duplicateCount = reports.filter((r) => r.status === 'duplicate').length;

  const handleModerateSingle = async (
    id: string | number,
    newStatus: HazardStatus,
    notes?: string
  ): Promise<boolean> => {
    setModeratingId(id);
    try {
      await reportService.moderateReport(id, newStatus, notes);
      setReports((prev) =>
        prev.map((r) =>
          r.id === id
            ? { ...r, status: newStatus, resolutionNotes: notes || r.resolutionNotes }
            : r
        )
      );
      showToast(`Report updated to ${newStatus}`);
      return true;
    } catch (err) {
      console.error('Failed to moderate report:', err);
      showToast('Error updating report status');
      return false;
    } finally {
      setModeratingId(null);
    }
  };

  const openResolveModal = (report: HazardReport) => {
    setResolveTarget({ id: report.id, isBatch: false, title: report.title });
    setResolutionNotes(report.resolutionNotes || '');
  };

  const openBatchResolveModal = () => {
    if (selectedIds.size === 0) return;
    setResolveTarget({ isBatch: true, title: `${selectedIds.size} Selected Hazards` });
    setResolutionNotes('');
  };

  const handleConfirmResolution = async () => {
    if (!resolveTarget) return;
    setSubmittingResolution(true);
    const trimmedNotes = resolutionNotes.trim();
    const notesPayload = trimmedNotes.length > 0 ? trimmedNotes : undefined;
    try {
      if (resolveTarget.isBatch) {
        const ids = Array.from(selectedIds);
        const results = await Promise.allSettled(
          ids.map((id) => reportService.moderateReport(id, 'resolved', notesPayload))
        );
        const succeeded = new Set<string | number>();
        const failedIds = new Set<string | number>();
        results.forEach((res, idx) => {
          if (res.status === 'fulfilled') {
            succeeded.add(ids[idx]);
          } else {
            failedIds.add(ids[idx]);
          }
        });
        if (succeeded.size > 0) {
          setReports((prev) =>
            prev.map((r) =>
              succeeded.has(r.id)
                ? {
                    ...r,
                    status: 'resolved',
                    resolutionNotes: notesPayload ?? r.resolutionNotes,
                  }
                : r
            )
          );
        }
        if (failedIds.size === 0) {
          showToast(`${succeeded.size} reports marked as resolved`);
          setSelectedIds(new Set());
          setResolveTarget(null);
          setResolutionNotes('');
        } else if (succeeded.size > 0) {
          showToast(`Resolved ${succeeded.size}/${ids.length} reports; ${failedIds.size} failed`);
          setSelectedIds(failedIds);
        } else {
          showToast('Failed to apply resolution to selected reports');
        }
      } else if (resolveTarget.id) {
        const ok = await handleModerateSingle(resolveTarget.id, 'resolved', notesPayload);
        if (ok) {
          setResolveTarget(null);
          setResolutionNotes('');
        }
      }
    } catch (err) {
      console.error('Resolution failed:', err);
      showToast('Failed to apply resolution');
    } finally {
      setSubmittingResolution(false);
    }
  };

  const handleBatchStatus = async (newStatus: HazardStatus) => {
    if (selectedIds.size === 0) return;
    if (newStatus === 'fake' || newStatus === 'duplicate') {
      const label = newStatus === 'fake' ? 'FAKE' : 'DUPLICATE';
      if (
        !window.confirm(
          `Mark ${selectedIds.size} selected hazard report(s) as ${label}?`
        )
      ) {
        return;
      }
    }
    const ids = Array.from(selectedIds);
    setModeratingId('batch');
    try {
      const results = await Promise.allSettled(
        ids.map((id) => reportService.moderateReport(id, newStatus))
      );
      const succeeded = new Set<string | number>();
      const failedIds = new Set<string | number>();
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          succeeded.add(ids[idx]);
        } else {
          failedIds.add(ids[idx]);
        }
      });
      if (succeeded.size > 0) {
        setReports((prev) =>
          prev.map((r) => (succeeded.has(r.id) ? { ...r, status: newStatus } : r))
        );
      }
      if (failedIds.size === 0) {
        showToast(`${succeeded.size} reports marked as ${newStatus}`);
        setSelectedIds(new Set());
      } else if (succeeded.size > 0) {
        showToast(`Updated ${succeeded.size}/${ids.length} to ${newStatus}; ${failedIds.size} failed`);
        setSelectedIds(failedIds);
      } else {
        showToast('Batch moderation failed');
      }
    } catch (err) {
      console.error('Batch status update failed:', err);
      showToast('Batch moderation failed');
    } finally {
      setModeratingId(null);
    }
  };

  const handleCreateAdminHazard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newHazardTitle.trim().length < 3) {
      showToast('Hazard title must be at least 3 characters');
      return;
    }
    if (!isValidCoord(newHazardLat, newHazardLng)) {
      showToast('Please provide valid coordinates (Lat: -90..90, Lng: -180..180)');
      return;
    }
    const lat = Number(newHazardLat);
    const lng = Number(newHazardLng);

    setSubmittingHazard(true);
    try {
      const created = await reportService.createReport({
        title: newHazardTitle.trim(),
        category: newHazardCategory,
        severity: newHazardSeverity,
        latitude: lat,
        longitude: lng,
        description: newHazardDesc.trim() || undefined,
      });

      setReports((prev) => [created, ...prev]);
      setShowAddHazardModal(false);
      setNewHazardTitle('');
      setNewHazardDesc('');
      showToast('Official city hazard pin dispatched successfully!');
    } catch (err: any) {
      console.error('Failed to create hazard pin:', err);
      showToast(err?.response?.data?.message || 'Failed to dispatch hazard pin');
    } finally {
      setSubmittingHazard(false);
    }
  };

  // Filter pipeline
  const filteredReports = useMemo(() => {
    const needle = searchTerm.toLowerCase().trim();
    return reports.filter((r) => {
      const matchesSearch =
        !needle ||
        String(r.id).toLowerCase() === needle ||
        (r.title?.toLowerCase() || '').includes(needle) ||
        (r.description?.toLowerCase() || '').includes(needle) ||
        (r.reporterName?.toLowerCase() || '').includes(needle);

      const matchesCategory =
        selectedCategory === 'all' || r.category === selectedCategory;

      const matchesStatus =
        selectedStatus === 'all' || r.status === selectedStatus;

      return matchesSearch && matchesCategory && matchesStatus;
    });
  }, [reports, searchTerm, selectedCategory, selectedStatus]);

  const totalPages = Math.max(1, Math.ceil(filteredReports.length / pageSize));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const paginatedReports = useMemo(() => {
    const safePage = Math.min(currentPage, totalPages);
    const startIndex = (safePage - 1) * pageSize;
    return filteredReports.slice(startIndex, startIndex + pageSize);
  }, [filteredReports, currentPage, totalPages, pageSize]);

  const allFilteredSelected =
    filteredReports.length > 0 &&
    filteredReports.every((r) => selectedIds.has(r.id));

  const lastSelectedIndexRef = useRef<number | null>(null);

  // Reset Shift+click range anchor and prune hidden selections whenever pagination, filters, search, or reports change
  useEffect(() => {
    lastSelectedIndexRef.current = null;
  }, [currentPage, pageSize, selectedCategory, selectedStatus, searchTerm]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visibleIds = new Set(filteredReports.map((r) => r.id));
      let changed = false;
      const next = new Set<string | number>();
      for (const id of prev) {
        if (visibleIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [filteredReports]);

  const toggleSelectReport = (id: string | number, event?: React.MouseEvent) => {
    const currentIndex = paginatedReports.findIndex((r) => r.id === id);

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (event?.shiftKey && lastSelectedIndexRef.current !== null && currentIndex !== -1) {
        const start = Math.min(lastSelectedIndexRef.current, currentIndex);
        const end = Math.max(lastSelectedIndexRef.current, currentIndex);
        for (let i = start; i <= end; i++) {
          next.add(paginatedReports[i].id);
        }
      } else {
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      return next;
    });

    lastSelectedIndexRef.current = currentIndex;
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredReports.map((r) => r.id)));
    }
  };

  return (
    <div className="p-3 sm:p-6 space-y-4 sm:space-y-6 relative max-w-full">
      {/* Toast Feedback */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-[10100] bg-indigo-600 text-white px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-bottom-2 border border-indigo-400">
          <Sparkles className="w-4 h-4 text-indigo-200" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white tracking-tight">
            Hazard & Incident Moderation
          </h1>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            Review, verify, resolve with dispatch notes, or purge spam community hazards
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setShowAddHazardModal(true)}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-lg shadow-emerald-900/30 transition-all active:scale-95"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>+ Add Hazard Pin</span>
          </button>

          <button
            onClick={loadReports}
            disabled={isLoading}
            className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh Reports</span>
          </button>
        </div>
      </div>

      {/* Interactive Top StatCards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5 sm:gap-3.5">
        <div className={selectedStatus === 'all' ? 'ring-2 ring-indigo-500 rounded-2xl' : ''}>
          <StatCard
            title="Total Reports"
            value={totalCount}
            subtitle={selectedStatus === 'all' ? '● Showing all' : 'Click to show all'}
            icon={<AlertTriangle className="w-5 h-5 text-indigo-400" />}
            color="indigo"
            onClick={() => {
              setSelectedStatus('all');
              setCurrentPage(1);
            }}
          />
        </div>

        <div className={selectedStatus === 'active' ? 'ring-2 ring-amber-500 rounded-2xl' : ''}>
          <StatCard
            title="Active / Pending"
            value={activeCount}
            subtitle={selectedStatus === 'active' ? '● Filtered active' : 'Click to filter'}
            icon={<Clock className="w-5 h-5 text-amber-400" />}
            color="amber"
            onClick={() => {
              setSelectedStatus('active');
              setCurrentPage(1);
            }}
          />
        </div>

        <div className={selectedStatus === 'resolved' ? 'ring-2 ring-emerald-500 rounded-2xl' : ''}>
          <StatCard
            title="Resolved"
            value={resolvedCount}
            subtitle={selectedStatus === 'resolved' ? '● Filtered resolved' : 'Click to filter'}
            icon={<CheckCircle className="w-5 h-5 text-emerald-400" />}
            color="emerald"
            onClick={() => {
              setSelectedStatus('resolved');
              setCurrentPage(1);
            }}
          />
        </div>

        <div className={selectedStatus === 'fake' ? 'ring-2 ring-red-500 rounded-2xl' : ''}>
          <StatCard
            title="Flagged Fake"
            value={fakeCount}
            subtitle={selectedStatus === 'fake' ? '● Filtered fake' : 'Click to filter'}
            icon={<XCircle className="w-5 h-5 text-red-400" />}
            color="red"
            onClick={() => {
              setSelectedStatus('fake');
              setCurrentPage(1);
            }}
          />
        </div>

        <div className={selectedStatus === 'duplicate' ? 'ring-2 ring-purple-500 rounded-2xl' : ''}>
          <StatCard
            title="Duplicate"
            value={duplicateCount}
            subtitle={selectedStatus === 'duplicate' ? '● Filtered duplicate' : 'Click to filter'}
            icon={<ShieldCheck className="w-5 h-5 text-purple-400" />}
            color="purple"
            onClick={() => {
              setSelectedStatus('duplicate');
              setCurrentPage(1);
            }}
          />
        </div>
      </div>

      {/* Filter and Search Bar */}
      <HazardFilters
        searchTerm={searchTerm}
        onSearchChange={(val) => {
          setSearchTerm(val);
          setCurrentPage(1);
        }}
        selectedCategory={selectedCategory}
        onCategoryChange={(val) => {
          setSelectedCategory(val);
          setCurrentPage(1);
        }}
        selectedStatus={selectedStatus}
        onStatusChange={(val) => {
          setSelectedStatus(val);
          setCurrentPage(1);
        }}
        onReset={() => {
          setSelectedCategory('all');
          setSelectedStatus('all');
          setSearchTerm('');
          setCurrentPage(1);
        }}
      />

      {/* Persistent Fetch Error Banner */}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            onClick={loadReports}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Reports Table Component */}
      <HazardTable
        reports={paginatedReports}
        totalMatchingCount={filteredReports.length}
        isLoading={isLoading}
        loadError={loadError}
        selectedIds={selectedIds}
        allFilteredSelected={allFilteredSelected}
        onToggleSelectAll={toggleSelectAllFiltered}
        onToggleSelect={toggleSelectReport}
        onInspectPhoto={(report) => setInspectedReport(report)}
        onOpenAudit={(report) => setAuditTarget(report)}
        onOpenResolve={(report) => openResolveModal(report)}
        onModerateStatus={(id, status) => handleModerateSingle(id, status)}
        moderatingId={moderatingId}
        currentPage={currentPage}
        pageSize={pageSize}
        onPageChange={(p) => setCurrentPage(p)}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setCurrentPage(1);
        }}
      />

      {/* Floating Batch Action Bar */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-40 bg-obsidian-900/95 backdrop-blur-md border border-indigo-500/40 rounded-2xl px-3 sm:px-5 py-2.5 sm:py-3 shadow-2xl flex flex-wrap items-center justify-center gap-2 sm:gap-4 max-w-[95vw] animate-in fade-in slide-in-from-bottom-4">
          <div className="text-xs font-mono font-bold text-white flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping"></span>
            <span>{selectedIds.size} Selected</span>
          </div>

          <div className="h-4 w-px bg-white/20"></div>

          <div className="flex items-center gap-2">
            <button
              onClick={openBatchResolveModal}
              disabled={moderatingId === 'batch'}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
            >
              Batch Resolve
            </button>
            <button
              onClick={() => handleBatchStatus('fake')}
              disabled={moderatingId === 'batch'}
              className="px-3 py-1.5 rounded-xl bg-red-600/80 hover:bg-red-600 text-white text-xs font-semibold transition-colors"
            >
              Batch Fake
            </button>
            <button
              onClick={() => handleBatchStatus('duplicate')}
              disabled={moderatingId === 'batch'}
              className="px-3 py-1.5 rounded-xl bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-semibold transition-colors"
            >
              Batch Duplicate
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              disabled={moderatingId === 'batch'}
              className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white text-xs transition-colors disabled:opacity-50"
            >
              Deselect
            </button>
          </div>
        </div>
      )}

      {/* Resolution Notes Modal */}
      <HazardResolutionModal
        target={resolveTarget}
        onClose={() => setResolveTarget(null)}
        notes={resolutionNotes}
        onChangeNotes={setResolutionNotes}
        onConfirm={handleConfirmResolution}
        isSubmitting={submittingResolution}
      />

      {/* High-Resolution Photo & Evidence Inspector Modal */}
      {(() => {
        const safeInspectedPhoto = toSafeHttpUrl(inspectedReport?.photoUrl);
        return (
      <Modal
        isOpen={Boolean(inspectedReport && safeInspectedPhoto)}
        onClose={() => {
          setRejectReasonPreset('');
          setInspectedReport(null);
        }}
        title={
          inspectedReport
            ? `Hazard Evidence: #${inspectedReport.id} • ${inspectedReport.title}`
            : 'Hazard Photo Inspection'
        }
        maxWidth="4xl"
      >
        {inspectedReport && safeInspectedPhoto && (
          <div className="space-y-4">
            {/* High-res Image Preview */}
            <div className="relative group rounded-xl overflow-hidden border border-white/10 bg-black/70 flex items-center justify-center min-h-[300px] max-h-[60vh]">
              <img
                src={safeInspectedPhoto}
                alt={inspectedReport.title}
                className="w-full max-h-[60vh] object-contain"
              />
              <div className="absolute top-3 right-3 flex items-center gap-2">
                {Boolean(inspectedReport.exifFlagged) && (
                  <span
                    title={inspectedReport.exifWarning || 'EXIF metadata mismatch detected'}
                    className="px-2.5 py-1 rounded-full bg-amber-950/90 backdrop-blur-md border border-amber-500/50 text-[11px] font-mono text-amber-300 flex items-center gap-1.5 font-bold"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                    EXIF Flagged
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/10 text-[11px] font-mono text-emerald-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Photo Attached
                </span>
              </div>
            </div>

            {/* Tactical Evidence Dossier Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 p-3.5 rounded-xl bg-obsidian-800/80 border border-white/10 text-xs font-mono">
              {/* Reported Timestamp */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase text-gray-400 flex items-center gap-1 font-semibold">
                  <Calendar className="w-3 h-3 text-indigo-400" />
                  <span>Reported Timestamp</span>
                </div>
                <div className="text-white font-medium" data-tabular-nums="true">
                  {formatSafeDate(inspectedReport.createdAt, {
                    dateStyle: 'medium',
                    timeStyle: 'medium',
                  })}
                </div>
                {Boolean(inspectedReport.exifFlagged) && (
                  <div className="mt-1 space-y-0.5">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-semibold">
                      <AlertTriangle className="w-3 h-3 text-amber-400" />
                      EXIF Flagged
                    </span>
                    {inspectedReport.exifWarning && (
                      <p className="text-[10px] text-amber-200/80 leading-snug">
                        {inspectedReport.exifWarning}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Verified GPS Coordinates */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase text-gray-400 flex items-center gap-1 font-semibold">
                  <MapPin className="w-3 h-3 text-emerald-400" />
                  <span>Verified Coordinates</span>
                </div>
                <div className="text-emerald-300 font-medium" data-tabular-nums="true">
                  {isValidCoord(inspectedReport.latitude, inspectedReport.longitude)
                    ? `${Number(inspectedReport.latitude).toFixed(5)}, ${Number(inspectedReport.longitude).toFixed(5)}`
                    : 'N/A'}
                </div>
              </div>

              {/* Reporter / Category / Severity */}
              <div className="space-y-1">
                <div className="text-[10px] uppercase text-gray-400 flex items-center gap-1 font-semibold">
                  <Sparkles className="w-3 h-3 text-amber-400" />
                  <span>Category &amp; Severity</span>
                </div>
                <div className="text-gray-200 capitalize">
                  {(inspectedReport.category || 'other').replace(/_/g, ' ')} • Level {inspectedReport.severity}/5
                </div>
              </div>
            </div>

            {/* Footer Navigation & Fast Triage Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <div className="flex items-center gap-3 text-xs">
                <a
                  href={safeInspectedPhoto}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1 font-semibold"
                >
                  Raw Asset <ExternalLink className="w-3 h-3" />
                </a>
                {isValidCoord(inspectedReport.latitude, inspectedReport.longitude) && (
                    <>
                      <span className="text-white/20">&bull;</span>
                      <a
                        href={`https://www.google.com/maps?q=${encodeURIComponent(`${Number(inspectedReport.latitude)},${Number(inspectedReport.longitude)}`)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-400 hover:text-emerald-300 flex items-center gap-1 font-semibold"
                      >
                        Google Maps <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
              </div>

              {/* Fast Triage Buttons + Reject Reason Presets */}
              <div className="w-full space-y-2.5">
                {inspectedReport.status !== 'fake' && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-mono uppercase text-gray-400 mr-1">
                      Reject Reason:
                    </span>
                    {[
                      'Spam / unrelated',
                      'Duplicate report',
                      'Wrong location',
                      'Unclear photo',
                      'Already resolved',
                    ].map((reason) => (
                      <button
                        key={reason}
                        type="button"
                        onClick={() =>
                          setRejectReasonPreset((prev) =>
                            prev === reason ? '' : reason
                          )
                        }
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono border transition-colors ${
                          rejectReasonPreset === reason
                            ? 'bg-red-500/20 border-red-500/50 text-red-200'
                            : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                        }`}
                      >
                        {reason}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {inspectedReport.status !== 'active' && (
                    <button
                      disabled={moderatingId === inspectedReport.id}
                      onClick={async () => {
                        const ok = await handleModerateSingle(inspectedReport.id, 'active');
                        if (ok) {
                          setRejectReasonPreset('');
                          setInspectedReport(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  )}
                  {inspectedReport.status !== 'fake' && (
                    <button
                      disabled={moderatingId === inspectedReport.id}
                      onClick={async () => {
                        const ok = await handleModerateSingle(
                          inspectedReport.id,
                          'fake',
                          rejectReasonPreset || undefined
                        );
                        if (ok) {
                          setRejectReasonPreset('');
                          setInspectedReport(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-red-600/80 hover:bg-red-600 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Dismiss Fake</span>
                    </button>
                  )}
                  {inspectedReport.status !== 'duplicate' && (
                    <button
                      disabled={moderatingId === inspectedReport.id}
                      onClick={async () => {
                        const ok = await handleModerateSingle(
                          inspectedReport.id,
                          'duplicate',
                          'Duplicate report'
                        );
                        if (ok) {
                          setRejectReasonPreset('');
                          setInspectedReport(null);
                        }
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white text-xs font-semibold transition-colors disabled:opacity-50"
                    >
                      Duplicate
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
        );
      })()}

      {/* Manual Admin Hazard Pin Dispatch Modal */}
      <HazardDispatchModal
        isOpen={showAddHazardModal}
        onClose={() => setShowAddHazardModal(false)}
        onSubmit={handleCreateAdminHazard}
        title={newHazardTitle}
        onChangeTitle={setNewHazardTitle}
        category={newHazardCategory}
        onChangeCategory={setNewHazardCategory}
        severity={newHazardSeverity}
        onChangeSeverity={setNewHazardSeverity}
        latitude={newHazardLat}
        onChangeLatitude={setNewHazardLat}
        longitude={newHazardLng}
        onChangeLongitude={setNewHazardLng}
        description={newHazardDesc}
        onChangeDescription={setNewHazardDesc}
        isSubmitting={submittingHazard}
        isAdmin={isAdmin}
      />

      {/* Community Confirmation & Reporter Audit Modal */}
      <HazardAuditModal
        target={auditTarget}
        onClose={() => setAuditTarget(null)}
      />
    </div>
  );
};

export default HazardsPage;
