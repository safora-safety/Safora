import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ShieldAlert,
  MapPin,
  FileLock2,
  PlusCircle,
  Trash2,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Power,
  Search,
  UserX,
  RotateCcw,
  Map as MapIcon,
  Pencil,
} from 'lucide-react';
import { Badge } from '../components/common/Badge';
import { Modal } from '../components/common/Modal';
import { MapLocationPickerModal } from '../components/map/MapLocationPickerModal';
import { UserAvatar } from '../components/common/UserAvatar';
import {
  environmentService,
  AdvisoryRecord,
  SafeStopRecord,
  SafePlaceRecord,
  PlaceAuditsSummary,
} from '../services/environmentService';
import { sosService, MedicalCardAuditLogItem } from '../services/sosService';
import { userService, DeletionRequestItem } from '../services/userService';
import { isValidCoord, formatSafeDate } from '../utils/coord';

type OpsTab = 'advisories' | 'safe-stops' | 'audit-log' | 'deletion-requests';

export const SafetyOpsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<OpsTab>('advisories');
  const [mapPickerTarget, setMapPickerTarget] = useState<
    null | 'advisory' | 'stop' | 'search'
  >(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Advisories state
  const [advisories, setAdvisories] = useState<AdvisoryRecord[]>([]);
  const [loadingAdvisories, setLoadingAdvisories] = useState(false);
  const [advisoryError, setAdvisoryError] = useState<string | null>(null);
  const [advHeadline, setAdvHeadline] = useState('');
  const [advDescription, setAdvDescription] = useState('');
  const [advEvent, setAdvEvent] = useState('manual_notice');
  const [advSeverity, setAdvSeverity] = useState<'minor' | 'moderate' | 'severe' | 'extreme'>('moderate');
  const [advUrgency, setAdvUrgency] = useState<'past' | 'future' | 'expected' | 'immediate'>('expected');
  const [advLat, setAdvLat] = useState('');
  const [advLng, setAdvLng] = useState('');
  const [advRadiusKm, setAdvRadiusKm] = useState('');
  const [advDurationHours, setAdvDurationHours] = useState('24');
  const [creatingAdvisory, setCreatingAdvisory] = useState(false);
  const [deletingAdvisoryId, setDeletingAdvisoryId] = useState<number | null>(null);

  // Safe Stops state
  const [searchLat, setSearchLat] = useState('30.3165');
  const [searchLng, setSearchLng] = useState('78.0322');
  const [searchRadius, setSearchRadius] = useState('5000');
  const [safeStops, setSafeStops] = useState<SafeStopRecord[]>([]);
  const [nearbyPlaces, setNearbyPlaces] = useState<SafePlaceRecord[]>([]);
  const [auditSummary, setAuditSummary] = useState<PlaceAuditsSummary | null>(null);
  const [loadingStops, setLoadingStops] = useState(false);
  const [stopsError, setStopsError] = useState<string | null>(null);
  const [togglingStopId, setTogglingStopId] = useState<number | null>(null);

  // New Safe Stop form
  const [stopName, setStopName] = useState('');
  const [stopCategory, setStopCategory] = useState('campus_helpdesk');
  const [stopAddress, setStopAddress] = useState('');
  const [stopPhone, setStopPhone] = useState('');
  const [stopHours, setStopHours] = useState('24/7');
  const [stopHelpNote, setStopHelpNote] = useState('');
  const [stopLat, setStopLat] = useState('30.3165');
  const [stopLng, setStopLng] = useState('78.0322');
  const [creatingStop, setCreatingStop] = useState(false);
  const [editingStopId, setEditingStopId] = useState<number | null>(null);
  const [loadedFromOsm, setLoadedFromOsm] = useState(false);

  // Audit Log state
  const [auditEntries, setAuditEntries] = useState<MedicalCardAuditLogItem[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Account Deletion Requests state
  const [deletionRequests, setDeletionRequests] = useState<DeletionRequestItem[]>([]);
  const [loadingDeletions, setLoadingDeletions] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);
  const [deletionActionUserId, setDeletionActionUserId] = useState<string | number | null>(null);
  const [confirmApproveReq, setConfirmApproveReq] = useState<DeletionRequestItem | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advisoriesReqSeqRef = useRef(0);
  const stopsReqSeqRef = useRef(0);
  const auditReqSeqRef = useRef(0);
  const deletionsReqSeqRef = useRef(0);
  const lastStopsSearchKeyRef = useRef<string | null>(null);

  const showToast = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setFeedback((curr) => (curr?.message === message ? null : curr));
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

  const loadAdvisories = useCallback(async () => {
    const seq = ++advisoriesReqSeqRef.current;
    setLoadingAdvisories(true);
    setAdvisoryError(null);
    try {
      const list = await environmentService.getAdvisories();
      if (seq !== advisoriesReqSeqRef.current) return;
      setAdvisories(list);
    } catch (err: any) {
      if (seq !== advisoriesReqSeqRef.current) return;
      setAdvisoryError(
        err?.response?.data?.message || 'Unable to load active advisories.',
      );
    } finally {
      if (seq === advisoriesReqSeqRef.current) {
        setLoadingAdvisories(false);
      }
    }
  }, []);

  const loadSafeStops = useCallback(async () => {
    if (!isValidCoord(searchLat, searchLng)) {
      setStopsError('Enter valid search coordinates (Lat -90..90, Lng -180..180).');
      return;
    }
    const lat = Number(searchLat);
    const lng = Number(searchLng);
    const radius = Number(searchRadius);
    const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 5000;
    const searchKey = `${lat},${lng},${safeRadius}`;
    const isSameSearch = lastStopsSearchKeyRef.current === searchKey;
    lastStopsSearchKeyRef.current = searchKey;

    const seq = ++stopsReqSeqRef.current;
    setLoadingStops(true);
    setStopsError(null);
    try {
      const [nearby, summary] = await Promise.all([
        environmentService.getNearbySafePlaces(lat, lng, safeRadius, true),
        environmentService.getPlaceAuditsSummary(lat, lng, safeRadius),
      ]);
      if (seq !== stopsReqSeqRef.current) return;
      // Keep deactivated stops visible only when refreshing the exact same search area
      setSafeStops((prev) => {
        if (!isSameSearch) return nearby.safeStops;
        const incomingIds = new Set(nearby.safeStops.map((s) => s.id));
        const inactiveKept = prev.filter((s) => !s.isActive && !incomingIds.has(s.id));
        return [...nearby.safeStops, ...inactiveKept];
      });
      setNearbyPlaces(nearby.places);
      setAuditSummary(summary);
    } catch (err: any) {
      if (seq !== stopsReqSeqRef.current) return;
      setStopsError(
        err?.response?.data?.message || 'Unable to load nearby safe stops.',
      );
    } finally {
      if (seq === stopsReqSeqRef.current) {
        setLoadingStops(false);
      }
    }
  }, [searchLat, searchLng, searchRadius]);

  const loadAuditLog = useCallback(async () => {
    const seq = ++auditReqSeqRef.current;
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const entries = await sosService.getMedicalCardAuditLog(100);
      if (seq !== auditReqSeqRef.current) return;
      setAuditEntries(entries);
    } catch (err: any) {
      if (seq !== auditReqSeqRef.current) return;
      setAuditError(
        err?.response?.data?.message || 'Unable to load medical & evidence audit log.',
      );
    } finally {
      if (seq === auditReqSeqRef.current) {
        setLoadingAudit(false);
      }
    }
  }, []);

  const loadDeletionRequests = useCallback(async () => {
    const seq = ++deletionsReqSeqRef.current;
    setLoadingDeletions(true);
    setDeletionError(null);
    try {
      const requests = await userService.getDeletionRequests();
      if (seq !== deletionsReqSeqRef.current) return;
      setDeletionRequests(requests);
    } catch (err: any) {
      if (seq !== deletionsReqSeqRef.current) return;
      setDeletionError(
        err?.response?.data?.message || 'Unable to load pending account deletion requests.',
      );
    } finally {
      if (seq === deletionsReqSeqRef.current) {
        setLoadingDeletions(false);
      }
    }
  }, []);

  // Load deletion requests count on mount so the badge stays accurate across tabs
  useEffect(() => {
    loadDeletionRequests();
  }, [loadDeletionRequests]);

  useEffect(() => {
    if (activeTab === 'advisories') {
      loadAdvisories();
    } else if (activeTab === 'safe-stops') {
      loadSafeStops();
    } else if (activeTab === 'audit-log') {
      loadAuditLog();
    } else if (activeTab === 'deletion-requests') {
      loadDeletionRequests();
    }
  }, [activeTab, loadAdvisories, loadSafeStops, loadAuditLog, loadDeletionRequests]);

  const handleRejectDeletion = async (req: DeletionRequestItem) => {
    if (
      !window.confirm(
        `Reject deletion request and restore account "${req.name}" (${req.email})?`,
      )
    ) {
      return;
    }
    setDeletionActionUserId(req.userId);
    try {
      await userService.rejectDeletionRequest(req.userId);
      setDeletionRequests((prev) => prev.filter((item) => String(item.userId) !== String(req.userId)));
      showToast('success', `Deletion request rejected. Account "${req.name}" has been restored.`);
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message || 'Failed to reject deletion request.',
      );
    } finally {
      setDeletionActionUserId(null);
    }
  };

  const handleConfirmApproveDeletion = async () => {
    if (!confirmApproveReq) return;
    const target = confirmApproveReq;
    setDeletionActionUserId(target.userId);
    try {
      await userService.approveDeletionRequest(target.userId);
      setDeletionRequests((prev) =>
        prev.filter((item) => String(item.userId) !== String(target.userId)),
      );
      setConfirmApproveReq(null);
      showToast(
        'success',
        `Account "${target.name}" permanently deleted. SOS stats anonymized and confirmation email sent.`,
      );
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message || 'Failed to approve permanent account deletion.',
      );
    } finally {
      setDeletionActionUserId(null);
    }
  };

  const pendingDeletionCount = deletionRequests.filter(
    (r) => !r.deletionStatus || r.deletionStatus === 'pending_review',
  ).length;

  const getRoleBadgeVariant = (role?: string) => {
    if (role === 'admin') return 'purple' as const;
    if (role === 'moderator') return 'info' as const;
    return 'neutral' as const;
  };

  const getCountdownBadge = (daysRemaining: number | null) => {
    if (daysRemaining == null) {
      return { variant: 'neutral' as const, label: 'Date TBD' };
    }
    if (daysRemaining <= 0) {
      return { variant: 'danger' as const, label: 'Due Today' };
    }
    if (daysRemaining <= 3) {
      return {
        variant: 'danger' as const,
        label: `${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left`,
      };
    }
    if (daysRemaining <= 10) {
      return {
        variant: 'warning' as const,
        label: `${daysRemaining} days left`,
      };
    }
    return {
      variant: 'info' as const,
      label: `${daysRemaining} days left`,
    };
  };

  const handleCreateAdvisory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (advHeadline.trim().length < 5) {
      showToast('error', 'Headline must be at least 5 characters.');
      return;
    }
    const hasLat = advLat.trim().length > 0;
    const hasLng = advLng.trim().length > 0;
    if (hasLat !== hasLng) {
      showToast('error', 'Provide both Latitude and Longitude together, or leave both empty.');
      return;
    }
    if (hasLat && !isValidCoord(advLat, advLng)) {
      showToast('error', 'Enter valid coordinates (Lat -90..90, Lng -180..180).');
      return;
    }
    const hasRadius = advRadiusKm.trim().length > 0;
    if (hasRadius && (!hasLat || !hasLng)) {
      showToast('error', 'Coordinates are required when specifying a radius.');
      return;
    }
    const parsedRadius = hasRadius ? Number(advRadiusKm) : null;
    if (hasRadius && (parsedRadius === null || !Number.isFinite(parsedRadius) || parsedRadius < 0.1 || parsedRadius > 200)) {
      showToast('error', 'Radius must be between 0.1 and 200 km.');
      return;
    }
    const parsedDuration = Number(advDurationHours);
    if (!Number.isFinite(parsedDuration) || parsedDuration < 1 || parsedDuration > 168) {
      showToast('error', 'Duration must be a number between 1 and 168 hours.');
      return;
    }

    setCreatingAdvisory(true);
    try {
      const created = await environmentService.createAdvisory({
        headline: advHeadline.trim(),
        description: advDescription.trim() || null,
        event: advEvent.trim() || 'manual_notice',
        severity: advSeverity,
        urgency: advUrgency,
        centerLat: hasLat ? Number(advLat) : null,
        centerLng: hasLng ? Number(advLng) : null,
        radiusKm: parsedRadius,
        durationHours: parsedDuration,
      });
      setAdvisories((prev) => [created, ...prev]);
      setAdvHeadline('');
      setAdvDescription('');
      setAdvLat('');
      setAdvLng('');
      setAdvRadiusKm('');
      showToast('success', 'Manual safety advisory published.');
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message || 'Failed to publish advisory.',
      );
    } finally {
      setCreatingAdvisory(false);
    }
  };

  const handleDeleteAdvisory = async (id: number) => {
    if (!window.confirm(`Delete advisory #${id}? This action is audit-logged.`)) {
      return;
    }
    setDeletingAdvisoryId(id);
    try {
      await environmentService.deleteAdvisory(id);
      setAdvisories((prev) => prev.filter((a) => a.id !== id));
      showToast('success', `Advisory #${id} deleted.`);
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message || 'Failed to delete advisory.',
      );
    } finally {
      setDeletingAdvisoryId(null);
    }
  };

  const resetStopForm = () => {
    setEditingStopId(null);
    setLoadedFromOsm(false);
    setStopName('');
    setStopCategory('campus_helpdesk');
    setStopAddress('');
    setStopPhone('');
    setStopHours('24/7');
    setStopHelpNote('');
    setStopLat('30.3165');
    setStopLng('78.0322');
  };

  const handleStartEditStop = (stop: SafeStopRecord) => {
    setEditingStopId(stop.id);
    setLoadedFromOsm(false);
    setStopName(stop.name || '');
    setStopCategory(stop.category || 'campus_helpdesk');
    setStopAddress(stop.address || '');
    setStopPhone(stop.phone || '');
    setStopHours(stop.openingHours || '24/7');
    setStopHelpNote(stop.helpNote || '');
    setStopLat(String(stop.latitude));
    setStopLng(String(stop.longitude));
  };

  const handleCreateStop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stopName.trim().length < 2 || !isValidCoord(stopLat, stopLng)) {
      showToast('error', 'Stop name (at least 2 characters) and valid coordinates are required.');
      return;
    }
    const trimmedPhone = stopPhone.trim();
    if (trimmedPhone.length > 0 && !/^[+()\d\s-]{7,30}$/.test(trimmedPhone)) {
      showToast('error', 'Phone number must be 7–30 characters (digits, +, -, (), spaces).');
      return;
    }
    const lat = Number(stopLat);
    const lng = Number(stopLng);
    setCreatingStop(true);
    try {
      if (editingStopId !== null) {
        const updated = await environmentService.updateSafeStop(editingStopId, {
          name: stopName.trim(),
          category: stopCategory.trim() || null,
          address: stopAddress.trim() || null,
          phone: trimmedPhone || null,
          openingHours: stopHours.trim() || null,
          helpNote: stopHelpNote.trim() || null,
          latitude: lat,
          longitude: lng,
        });
        setSafeStops((prev) =>
          prev.map((s) => (s.id === editingStopId ? updated : s)),
        );
        resetStopForm();
        showToast('success', `Verified Safe Stop "${updated.name}" updated.`);
      } else {
        const created = await environmentService.createSafeStop({
          name: stopName.trim(),
          category: stopCategory.trim() || null,
          address: stopAddress.trim() || null,
          phone: trimmedPhone || null,
          openingHours: stopHours.trim() || null,
          helpNote: stopHelpNote.trim() || null,
          latitude: lat,
          longitude: lng,
        });
        setSafeStops((prev) => [created, ...prev]);
        resetStopForm();
        showToast('success', `Verified Safe Stop "${created.name}" created.`);
      }
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message ||
          (editingStopId !== null
            ? 'Failed to update verified safe stop.'
            : 'Failed to create verified safe stop.'),
      );
    } finally {
      setCreatingStop(false);
    }
  };

  const handlePrefillOsmPlace = (place: SafePlaceRecord) => {
    setEditingStopId(null);
    setLoadedFromOsm(true);
    setStopName(place.name || '');
    setStopCategory(place.type || 'campus_helpdesk');
    setStopAddress('');
    setStopPhone(place.phone || '');
    setStopHours(place.openingHours || '24/7');
    setStopHelpNote('Verified from public OSM safe place');
    setStopLat(String(place.latitude));
    setStopLng(String(place.longitude));
    showToast('success', `Loaded "${place.name}" into form. Review and click Update Safe Place to verify it.`);
  };

  const handleToggleStopActive = async (stop: SafeStopRecord) => {
    setTogglingStopId(stop.id);
    try {
      const updated = await environmentService.updateSafeStop(stop.id, {
        isActive: !stop.isActive,
      });
      setSafeStops((prev) =>
        prev.map((s) => (s.id === stop.id ? updated : s)),
      );
      showToast(
        'success',
        `"${updated.name}" marked ${updated.isActive ? 'ACTIVE' : 'INACTIVE'}.`,
      );
    } catch (err: any) {
      showToast(
        'error',
        err?.response?.data?.message || 'Failed to update safe stop status.',
      );
    } finally {
      setTogglingStopId(null);
    }
  };

  const severityBadgeVariant = (severity: AdvisoryRecord['severity']) => {
    if (severity === 'extreme' || severity === 'severe') return 'danger' as const;
    if (severity === 'moderate') return 'warning' as const;
    return 'info' as const;
  };

  return (
    <div className="p-3 sm:p-6 space-y-6 max-w-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-black text-white tracking-tight">
              Safety Operations Console
            </h1>
            <Badge variant="info" size="sm">
              ADMIN ONLY
            </Badge>
          </div>
          <p className="text-xs text-gray-400 font-mono mt-0.5">
            LOC-3 Regional Advisories &bull; MAP-7b Verified Safe Stops &bull; MED-1 / ADM-4 Audit Log &bull; Account Deletion Queue
          </p>
        </div>

        <button
          onClick={() => {
            if (activeTab === 'advisories') loadAdvisories();
            else if (activeTab === 'safe-stops') loadSafeStops();
            else if (activeTab === 'audit-log') loadAuditLog();
            else loadDeletionRequests();
          }}
          disabled={loadingAdvisories || loadingStops || loadingAudit || loadingDeletions}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors self-start sm:self-auto disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              loadingAdvisories || loadingStops || loadingAudit || loadingDeletions
                ? 'animate-spin'
                : ''
            }`}
          />
          <span>Refresh Tab</span>
        </button>
      </div>

      {/* Fixed Toast Feedback */}
      {feedback && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-[10100] max-w-md px-4 py-3 rounded-xl border text-xs font-mono flex items-center justify-between gap-3 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
              : 'bg-red-950/90 border-red-500/50 text-red-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-75 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 rounded-2xl bg-obsidian-850 border border-white/10 w-fit max-w-full">
        <button
          onClick={() => setActiveTab('advisories')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'advisories'
              ? 'bg-indigo-600 text-white shadow-md'
              : 'text-gray-400 hover:text-white hover:bg-white/5'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          <span>Advisories</span>
        </button>
        <button
          onClick={() => setActiveTab('safe-stops')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'safe-stops'
              ? 'bg-indigo-600 text-white shadow-md'
              : 'text-gray-400 hover:text-white hover:bg-white/5'
          }`}
        >
          <MapPin className="w-4 h-4" />
          <span>Verified Safe Stops</span>
        </button>
        <button
          onClick={() => setActiveTab('audit-log')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'audit-log'
              ? 'bg-indigo-600 text-white shadow-md'
              : 'text-gray-400 hover:text-white hover:bg-white/5'
          }`}
        >
          <FileLock2 className="w-4 h-4" />
          <span>Medical &amp; Evidence Audit Log</span>
        </button>
        <button
          onClick={() => setActiveTab('deletion-requests')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all ${
            activeTab === 'deletion-requests'
              ? 'bg-indigo-600 text-white shadow-md'
              : 'text-gray-400 hover:text-white hover:bg-white/5'
          }`}
        >
          <UserX className="w-4 h-4" />
          <span>Deletion Requests</span>
          <span
            className={`ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none ${
              pendingDeletionCount > 0
                ? activeTab === 'deletion-requests'
                  ? 'bg-amber-400 text-obsidian-950'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'bg-white/10 text-gray-300'
            }`}
          >
            {pendingDeletionCount}
          </span>
        </button>
      </div>

      {/* TAB 1: ADVISORIES */}
      {activeTab === 'advisories' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Create Manual Advisory Form */}
          <form
            onSubmit={handleCreateAdvisory}
            className="lg:col-span-5 p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl h-fit"
          >
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <PlusCircle className="w-4 h-4 text-indigo-400" />
              <span>Publish Manual Advisory</span>
            </div>

            <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>Publishing immediately sends a push notification to subscribed mobile users.</span>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-mono text-gray-400 mb-1">Headline *</label>
                <input
                  type="text"
                  required
                  minLength={5}
                  maxLength={240}
                  value={advHeadline}
                  onChange={(e) => setAdvHeadline(e.target.value)}
                  placeholder="e.g., Heavy rain alert near Rajpur Road corridor"
                  className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 focus:border-indigo-500 text-white outline-none"
                />
              </div>

              <div>
                <label className="block font-mono text-gray-400 mb-1">Description</label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={advDescription}
                  onChange={(e) => setAdvDescription(e.target.value)}
                  placeholder="Detailed citizen guidance or alternate route recommendation..."
                  className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 focus:border-indigo-500 text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Severity</label>
                  <select
                    value={advSeverity}
                    onChange={(e) => setAdvSeverity(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white outline-none"
                  >
                    <option value="minor">Minor</option>
                    <option value="moderate">Moderate</option>
                    <option value="severe">Severe</option>
                    <option value="extreme">Extreme</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Urgency</label>
                  <select
                    value={advUrgency}
                    onChange={(e) => setAdvUrgency(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white outline-none"
                  >
                    <option value="immediate">Immediate</option>
                    <option value="expected">Expected</option>
                    <option value="future">Future</option>
                    <option value="past">Past</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Event Tag</label>
                  <input
                    type="text"
                    value={advEvent}
                    onChange={(e) => setAdvEvent(e.target.value)}
                    placeholder="manual_notice"
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Duration (Hours)</label>
                  <input
                    type="number"
                    min="1"
                    max="168"
                    value={advDurationHours}
                    onChange={(e) => setAdvDurationHours(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-mono text-gray-400 mb-1 text-[10px]">Lat (Opt)</label>
                  <input
                    type="number"
                    step="any"
                    value={advLat}
                    onChange={(e) => setAdvLat(e.target.value)}
                    placeholder="30.3165"
                    className="w-full px-2.5 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1 text-[10px]">Lng (Opt)</label>
                  <input
                    type="number"
                    step="any"
                    value={advLng}
                    onChange={(e) => setAdvLng(e.target.value)}
                    placeholder="78.0322"
                    className="w-full px-2.5 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1 text-[10px]">Radius km</label>
                  <input
                    type="number"
                    step="any"
                    min="0.1"
                    max="200"
                    value={advRadiusKm}
                    onChange={(e) => setAdvRadiusKm(e.target.value)}
                    placeholder="5"
                    className="w-full px-2.5 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMapPickerTarget('advisory')}
                className="w-full py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 font-mono text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <MapIcon className="w-3.5 h-3.5 text-indigo-300" />
                <span>Pick Center on Map</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={creatingAdvisory}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs transition-colors disabled:opacity-50"
            >
              {creatingAdvisory ? 'Publishing...' : 'Publish Advisory'}
            </button>
          </form>

          {/* Active Advisories List */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                Active Advisories ({advisories.length})
              </h2>
              <span className="text-[10px] font-mono text-gray-400">
                USGS / SACHET / Manual
              </span>
            </div>

            {advisoryError && (
              <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs font-mono flex flex-wrap items-center justify-between gap-2">
                <span>{advisoryError}</span>
                <button
                  type="button"
                  onClick={loadAdvisories}
                  className="px-2.5 py-1 rounded-lg bg-red-600/80 hover:bg-red-500 text-white font-semibold shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {loadingAdvisories && advisories.length === 0 ? (
              <p className="text-xs font-mono text-gray-500 py-8 text-center">
                Loading active advisories...
              </p>
            ) : advisories.length === 0 ? (
              <div className="py-10 text-center text-xs font-mono text-gray-500 border border-dashed border-white/10 rounded-xl">
                No active safety advisories right now.
              </div>
            ) : (
              <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                {advisories.map((adv) => (
                  <div
                    key={adv.id}
                    className="p-4 rounded-xl bg-obsidian-900/70 border border-white/10 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant={severityBadgeVariant(adv.severity)} size="sm">
                            {adv.severity.toUpperCase()}
                          </Badge>
                          <Badge variant="neutral" size="sm">
                            {adv.source.toUpperCase()}
                          </Badge>
                          <span className="text-[10px] font-mono text-gray-500 uppercase">
                            {adv.urgency}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-white">{adv.headline}</h3>
                      </div>
                      <button
                        onClick={() => handleDeleteAdvisory(adv.id)}
                        disabled={deletingAdvisoryId === adv.id}
                        className="p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 transition-colors disabled:opacity-50 shrink-0"
                        title="Delete advisory"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {adv.description && (
                      <p className="text-xs text-gray-300 leading-relaxed">
                        {adv.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono text-gray-400 pt-1 border-t border-white/5">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        Expires: {formatSafeDate(adv.expiresAt)}
                      </span>
                      {adv.centerLat != null && adv.centerLng != null && isValidCoord(adv.centerLat, adv.centerLng) && (
                        <span className="flex items-center gap-1 text-indigo-300">
                          <MapPin className="w-3 h-3" />
                          {Number(adv.centerLat).toFixed(4)}, {Number(adv.centerLng).toFixed(4)}
                          {adv.radiusKm != null ? ` (${adv.radiusKm} km)` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: VERIFIED SAFE STOPS */}
      {activeTab === 'safe-stops' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Add Verified Safe Stop Form */}
          <form
            onSubmit={handleCreateStop}
            className="lg:col-span-5 p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl h-fit"
          >
            <div className="flex items-center justify-between gap-2 text-sm font-bold text-white">
              <div className="flex items-center gap-2">
                {editingStopId !== null || loadedFromOsm ? (
                  <Pencil className="w-4 h-4 text-indigo-400" />
                ) : (
                  <PlusCircle className="w-4 h-4 text-emerald-400" />
                )}
                <span>
                  {editingStopId !== null
                    ? `Edit Safe Stop #${editingStopId}`
                    : loadedFromOsm
                      ? 'Update Safe Place'
                      : 'Add Verified Safe Stop'}
                </span>
              </div>
              {(editingStopId !== null || loadedFromOsm) && (
                <button
                  type="button"
                  onClick={resetStopForm}
                  className="text-[11px] font-mono text-gray-400 hover:text-white"
                >
                  Cancel
                </button>
              )}
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-mono text-gray-400 mb-1">Stop Name *</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={stopName}
                  onChange={(e) => setStopName(e.target.value)}
                  placeholder="e.g., Campus Security Gate #2"
                  className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 focus:border-emerald-500 text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Category</label>
                  <select
                    value={stopCategory}
                    onChange={(e) => setStopCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white outline-none"
                  >
                    <option value="campus_helpdesk">Campus Helpdesk</option>
                    <option value="police_booth">Police Booth</option>
                    <option value="hospital">Hospital / ER</option>
                    <option value="pharmacy">24h Pharmacy</option>
                    <option value="transit_hub">Transit Hub</option>
                    <option value="verified_shop">Verified Shop</option>
                  </select>
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Opening Hours</label>
                  <input
                    type="text"
                    value={stopHours}
                    onChange={(e) => setStopHours(e.target.value)}
                    placeholder="24/7"
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-mono text-gray-400 mb-1">Address</label>
                <input
                  type="text"
                  value={stopAddress}
                  onChange={(e) => setStopAddress(e.target.value)}
                  placeholder="Street / Landmark"
                  className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Phone</label>
                  <input
                    type="text"
                    value={stopPhone}
                    onChange={(e) => setStopPhone(e.target.value)}
                    placeholder="+91 135 0000000"
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Help Note</label>
                  <input
                    type="text"
                    value={stopHelpNote}
                    onChange={(e) => setStopHelpNote(e.target.value)}
                    placeholder="Staffed desk at lobby"
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Latitude *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={stopLat}
                    onChange={(e) => setStopLat(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block font-mono text-gray-400 mb-1">Longitude *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={stopLng}
                    onChange={(e) => setStopLng(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-obsidian-900 border border-white/10 text-white font-mono outline-none"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMapPickerTarget('stop')}
                className="w-full py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 font-mono text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <MapIcon className="w-3.5 h-3.5 text-emerald-300" />
                <span>{editingStopId !== null ? 'Reposition Safe Stop on Map' : 'Pick Safe Stop on Map'}</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={creatingStop}
              className={`w-full py-2.5 rounded-xl text-white font-semibold text-xs transition-colors disabled:opacity-50 ${
                editingStopId !== null || loadedFromOsm
                  ? 'bg-indigo-600 hover:bg-indigo-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {creatingStop
                ? 'Saving...'
                : editingStopId !== null || loadedFromOsm
                  ? 'Update Safe Place'
                  : 'Create Verified Safe Stop'}
            </button>
          </form>

          {/* Nearby Verified Safe Stops List */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                  Verified Safe Stops ({safeStops.length})
                </h2>
                <p className="text-[11px] font-mono text-gray-400">
                  {nearbyPlaces.length} public OSM safe place(s) in radius
                  {auditSummary?.available
                    ? ` • ${auditSummary.auditCount} audit(s)${
                        auditSummary.overallScore != null && Number.isFinite(Number(auditSummary.overallScore))
                          ? ` (avg ${Number(auditSummary.overallScore).toFixed(1)}/5)`
                          : ''
                      }`
                    : ''}
                </p>
              </div>

              <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 text-xs font-mono shrink-0">
                <button
                  type="button"
                  onClick={() => setMapPickerTarget('search')}
                  title="Pick search center on map"
                  className="p-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-300 transition-colors shrink-0"
                >
                  <MapIcon className="w-3.5 h-3.5" />
                </button>
                <input
                  type="number"
                  step="any"
                  value={searchLat}
                  onChange={(e) => setSearchLat(e.target.value)}
                  className="w-[84px] px-2 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 text-white tabular-nums outline-none"
                  aria-label="Search latitude"
                />
                <input
                  type="number"
                  step="any"
                  value={searchLng}
                  onChange={(e) => setSearchLng(e.target.value)}
                  className="w-[84px] px-2 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 text-white tabular-nums outline-none"
                  aria-label="Search longitude"
                />
                <select
                  value={searchRadius}
                  onChange={(e) => setSearchRadius(e.target.value)}
                  className="px-2 py-1.5 rounded-lg bg-obsidian-900 border border-white/10 text-white outline-none shrink-0"
                  aria-label="Search radius"
                >
                  <option value="2000">2 km</option>
                  <option value="5000">5 km</option>
                  <option value="10000">10 km</option>
                </select>
                <button
                  onClick={loadSafeStops}
                  disabled={loadingStops}
                  className="p-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50 shrink-0"
                  title="Search area"
                >
                  <Search className="w-4 h-4" />
                </button>
              </div>
            </div>

            {stopsError && (
              <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs font-mono flex flex-wrap items-center justify-between gap-2">
                <span>{stopsError}</span>
                <button
                  type="button"
                  onClick={loadSafeStops}
                  className="px-2.5 py-1 rounded-lg bg-red-600/80 hover:bg-red-500 text-white font-semibold shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {loadingStops && safeStops.length === 0 ? (
              <p className="text-xs font-mono text-gray-500 py-8 text-center">
                Querying PostGIS safe stops...
              </p>
            ) : safeStops.length === 0 && nearbyPlaces.length === 0 ? (
              <div className="py-10 text-center text-xs font-mono text-gray-500 border border-dashed border-white/10 rounded-xl">
                No verified safe stops found in this radius. Add one using the form.
              </div>
            ) : safeStops.length === 0 ? null : (
              <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                {safeStops.map((stop) => (
                  <div
                    key={stop.id}
                    className={`p-4 rounded-xl border space-y-2 ${
                      stop.isActive
                        ? 'bg-obsidian-900/70 border-emerald-500/20'
                        : 'bg-obsidian-900/40 border-white/10 opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge
                            variant={stop.isActive ? 'success' : 'neutral'}
                            size="sm"
                          >
                            {stop.isActive ? 'ACTIVE' : 'INACTIVE'}
                          </Badge>
                          {stop.category && (
                            <span className="text-[10px] font-mono uppercase text-indigo-300">
                              {stop.category.replace(/_/g, ' ')}
                            </span>
                          )}
                          {stop.distanceMeters != null && (
                            <span className="text-[10px] font-mono text-gray-400">
                              {stop.distanceMeters}m away
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold text-white">{stop.name}</h3>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEditStop(stop)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/30 text-indigo-300 transition-colors"
                          title="Edit safe stop"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          onClick={() => handleToggleStopActive(stop)}
                          disabled={togglingStopId === stop.id}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 shrink-0 ${
                            stop.isActive
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 text-amber-300'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-300'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>{stop.isActive ? 'Deactivate' : 'Activate'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="text-xs text-gray-300 space-y-0.5">
                      {stop.address && <p>{stop.address}</p>}
                      {stop.helpNote && (
                        <p className="text-gray-400 italic">{stop.helpNote}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono text-gray-400 pt-1 border-t border-white/5">
                      <span>
                        {isValidCoord(stop.latitude, stop.longitude)
                          ? `${Number(stop.latitude).toFixed(5)}, ${Number(stop.longitude).toFixed(5)}`
                          : 'N/A'}
                      </span>
                      {stop.openingHours && <span>Hours: {stop.openingHours}</span>}
                      {stop.phone && <span className="text-indigo-300">{stop.phone}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Public OSM Safe Places (fetched alongside Verified Safe Stops) */}
            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-indigo-300 uppercase font-mono tracking-wider">
                    Public OSM Safe Places ({nearbyPlaces.length})
                  </h3>
                  <p className="text-[10px] font-mono text-gray-500">
                    Live public police, hospitals, clinics &amp; pharmacies in radius. Click Verify to save one as a Verified Safe Stop.
                  </p>
                </div>
              </div>

              {nearbyPlaces.length === 0 ? (
                <div className="py-5 text-center text-[11px] font-mono text-gray-500 border border-dashed border-white/10 rounded-xl">
                  No public OSM safe places returned for this radius.
                </div>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {nearbyPlaces.map((place) => (
                    <div
                      key={`osm-${place.type}-${place.id}`}
                      className="p-3.5 rounded-xl border border-white/10 bg-obsidian-900/55 flex flex-wrap items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="info" size="sm">
                            {String(place.type || 'place').replace(/_/g, ' ')}
                          </Badge>
                          {place.distanceMeters != null && (
                            <span className="text-[10px] font-mono text-gray-400">
                              {place.distanceMeters}m away
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-white break-words">
                          {place.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-gray-400">
                          <span>
                            {isValidCoord(place.latitude, place.longitude)
                              ? `${Number(place.latitude).toFixed(5)}, ${Number(place.longitude).toFixed(5)}`
                              : 'N/A'}
                          </span>
                          {place.openingHours && <span>Hours: {place.openingHours}</span>}
                          {place.phone && <span className="text-indigo-300">{place.phone}</span>}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handlePrefillOsmPlace(place)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 transition-colors shrink-0"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>Verify</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MEDICAL & EVIDENCE AUDIT LOG */}
      {activeTab === 'audit-log' && (
        <div className="p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-4 shadow-xl">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                Medical &amp; Evidence Access Audit Log (Read-Only)
              </h2>
              <p className="text-xs text-gray-400 font-mono mt-0.5">
                Immutable staff access record for medical cards, evidence packet exports, and operational overrides
              </p>
            </div>
            <span className="text-[10px] font-mono text-gray-400">
              {auditEntries.length} entries loaded
            </span>
          </div>

          {auditError && (
            <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs font-mono flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{auditError}</span>
              </div>
              <button
                type="button"
                onClick={loadAuditLog}
                className="px-2.5 py-1 rounded-lg bg-red-600/80 hover:bg-red-500 text-white font-semibold shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loadingAudit && auditEntries.length === 0 ? (
            <p className="text-xs font-mono text-gray-500 py-8 text-center">
              Loading audit log entries...
            </p>
          ) : auditEntries.length === 0 ? (
            <div className="py-10 text-center text-xs font-mono text-gray-500 border border-dashed border-white/10 rounded-xl flex flex-col items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              <span>No sensitive staff audit events recorded yet.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-white/10 text-gray-400 uppercase tracking-wider text-[10px]">
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Target</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Outcome</th>
                    <th className="py-3 px-4">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-gray-300">
                  {auditEntries.map((entry) => {
                    const role = String(entry.metadata?.actorRole || '—');
                    const outcome = String(entry.metadata?.outcome || 'ok');
                    return (
                      <tr key={entry.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 px-4 font-sans font-semibold text-white">
                          {entry.actorName || (entry.actorId != null ? `Staff #${entry.actorId}` : 'System')}
                        </td>
                        <td className="py-3 px-4 text-indigo-300">{entry.action}</td>
                        <td className="py-3 px-4 text-gray-300">
                          {entry.targetType}
                          {entry.targetId != null ? ` #${entry.targetId}` : ''}
                        </td>
                        <td className="py-3 px-4 uppercase text-[10px] text-gray-400">{role}</td>
                        <td className="py-3 px-4">
                          <Badge
                            size="sm"
                            variant={
                              outcome === 'error'
                                ? 'danger'
                                : outcome === 'empty'
                                ? 'warning'
                                : 'success'
                            }
                          >
                            {outcome.toUpperCase()}
                          </Badge>
                        </td>
                        <td className="py-3 px-4 text-gray-400 whitespace-nowrap">
                          {formatSafeDate(entry.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: ACCOUNT DELETION REQUESTS */}
      {activeTab === 'deletion-requests' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-obsidian-850 border border-white/10 space-y-5 shadow-xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-sm font-bold text-white uppercase font-mono tracking-wider">
                  Account Deletion Requests Queue
                </h2>
                <Badge variant={pendingDeletionCount > 0 ? 'warning' : 'success'} size="sm">
                  {pendingDeletionCount} Pending
                </Badge>
              </div>
              <p className="text-xs text-gray-400 font-mono mt-0.5">
                Review member deletion requests before permanent erasure. Approving anonymizes SOS statistics and sends the final deletion email.
              </p>
            </div>
          </div>

          {deletionError && (
            <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs font-mono flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{deletionError}</span>
              </div>
              <button
                onClick={loadDeletionRequests}
                className="px-2.5 py-1 rounded-lg bg-red-600/80 hover:bg-red-500 text-white font-semibold shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loadingDeletions && deletionRequests.length === 0 ? (
            <div className="py-12 text-center text-xs font-mono text-gray-400">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-400" />
              Loading pending account deletion requests...
            </div>
          ) : deletionRequests.length === 0 ? (
            <div className="py-12 text-center text-xs font-mono text-gray-500 border border-dashed border-white/10 rounded-xl flex flex-col items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              <span className="text-gray-300 font-semibold">No pending account deletion requests</span>
              <span>When a member requests account deletion, it will appear here for admin review.</span>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/10 bg-obsidian-900/70 text-[10px] font-mono text-gray-400 uppercase tracking-widest">
                    <th className="py-3.5 px-4">Member</th>
                    <th className="py-3.5 px-4">Role</th>
                    <th className="py-3.5 px-4">Requested</th>
                    <th className="py-3.5 px-4">Scheduled &amp; Countdown</th>
                    <th className="py-3.5 px-4">Reason</th>
                    <th className="py-3.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {deletionRequests.map((req) => {
                    const isBusy = deletionActionUserId === req.userId;
                    const countdown = getCountdownBadge(req.daysRemaining);
                    return (
                      <tr
                        key={`del-req-${req.userId}`}
                        className="hover:bg-obsidian-800/40 transition-colors align-top"
                      >
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-3 min-w-[200px]">
                            <UserAvatar name={req.name} avatarUrl={req.avatarUrl} size="sm" />
                            <div className="min-w-0">
                              <div className="font-bold text-white truncate">{req.name}</div>
                              <div className="text-[11px] font-mono text-gray-400 truncate">
                                {req.email}
                              </div>
                              {req.phone && (
                                <div className="text-[10px] font-mono text-gray-500">
                                  {req.phone}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-4 whitespace-nowrap">
                          <Badge variant={getRoleBadgeVariant(req.role)} size="sm">
                            {req.role || 'user'}
                          </Badge>
                        </td>

                        <td className="py-4 px-4 font-mono text-gray-300 whitespace-nowrap">
                          {formatSafeDate(req.requestedAt, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })}
                        </td>

                        <td className="py-4 px-4 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1.5">
                            <span className="font-mono text-gray-200">
                              {formatSafeDate(req.scheduledFor, {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                              })}
                            </span>
                            <Badge variant={countdown.variant} size="sm">
                              <Clock className="w-3 h-3" />
                              <span>{countdown.label}</span>
                            </Badge>
                          </div>
                        </td>

                        <td className="py-4 px-4 max-w-[240px]">
                          {req.reason && req.reason.trim() ? (
                            <p
                              className="text-gray-300 leading-relaxed line-clamp-2"
                              title={req.reason}
                            >
                              {req.reason}
                            </p>
                          ) : (
                            <span className="text-gray-500 italic">No reason provided</span>
                          )}
                        </td>

                        <td className="py-4 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleRejectDeletion(req)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-semibold text-xs transition-colors disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{isBusy ? 'Processing...' : 'Reject & Restore'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmApproveReq(req)}
                              disabled={isBusy}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-red-500/45 text-red-300 font-semibold text-xs transition-colors disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Approve &amp; Permanently Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Permanent Account Deletion Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmApproveReq)}
        onClose={() => {
          if (deletionActionUserId === null) setConfirmApproveReq(null);
        }}
        title="Confirm Permanent Account Deletion"
        maxWidth="lg"
      >
        {confirmApproveReq && (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-obsidian-900 border border-white/10 flex items-center gap-3">
              <UserAvatar
                name={confirmApproveReq.name}
                avatarUrl={confirmApproveReq.avatarUrl}
                size="lg"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-white truncate">
                  {confirmApproveReq.name}
                </div>
                <div className="font-mono text-gray-400 truncate">
                  {confirmApproveReq.email}
                </div>
                <div className="mt-1.5 flex items-center flex-wrap gap-2">
                  <Badge variant={getRoleBadgeVariant(confirmApproveReq.role)} size="sm">
                    {confirmApproveReq.role || 'user'}
                  </Badge>
                  {confirmApproveReq.scheduledFor && (
                    <span className="text-[10px] font-mono text-amber-300">
                      Scheduled:{' '}
                      {formatSafeDate(confirmApproveReq.scheduledFor, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {confirmApproveReq.reason && confirmApproveReq.reason.trim() && (
              <div className="p-3 rounded-xl bg-obsidian-900/60 border border-white/5 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-gray-400">
                  Member Reason
                </div>
                <p className="text-gray-200 leading-relaxed">{confirmApproveReq.reason}</p>
              </div>
            )}

            <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/40 space-y-2.5 text-red-200">
              <div className="flex items-center gap-2 font-bold text-red-300 uppercase tracking-wider text-[11px] font-mono">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>This action is irreversible</span>
              </div>
              <ul className="space-y-1.5 list-disc list-inside text-red-100/90 leading-relaxed">
                <li>
                  <strong>Permanently deletes</strong> this user&apos;s personal account data and uploaded media assets (including profile avatar).
                </li>
                <li>
                  <strong>Anonymizes SOS statistics</strong> so aggregate response-time and safety records remain accurate without personal identifiers.
                </li>
                <li>
                  <strong>Sends the final deletion confirmation email</strong> to{' '}
                  <span className="font-mono text-white">{confirmApproveReq.email}</span>.
                </li>
              </ul>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setConfirmApproveReq(null)}
                disabled={deletionActionUserId !== null}
                className="px-4 py-2 rounded-xl bg-obsidian-800 hover:bg-obsidian-700 border border-white/10 text-gray-300 font-semibold transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmApproveDeletion}
                disabled={deletionActionUserId !== null}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors shadow-lg shadow-red-950/40 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {deletionActionUserId !== null
                    ? 'Deleting Account...'
                    : 'Confirm Permanent Deletion'}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <MapLocationPickerModal
        isOpen={mapPickerTarget !== null}
        onClose={() => setMapPickerTarget(null)}
        title={
          mapPickerTarget === 'advisory'
            ? 'Pick Advisory Center on Map'
            : mapPickerTarget === 'stop'
              ? 'Pick Verified Safe Stop Location'
              : 'Pick Nearby Search Center'
        }
        initialLatitude={
          mapPickerTarget === 'advisory'
            ? advLat
            : mapPickerTarget === 'stop'
              ? stopLat
              : searchLat
        }
        initialLongitude={
          mapPickerTarget === 'advisory'
            ? advLng
            : mapPickerTarget === 'stop'
              ? stopLng
              : searchLng
        }
        onSelect={(pickedLat, pickedLng) => {
          const latStr = pickedLat.toFixed(6);
          const lngStr = pickedLng.toFixed(6);
          if (mapPickerTarget === 'advisory') {
            setAdvLat(latStr);
            setAdvLng(lngStr);
          } else if (mapPickerTarget === 'stop') {
            setStopLat(latStr);
            setStopLng(lngStr);
          } else if (mapPickerTarget === 'search') {
            setSearchLat(latStr);
            setSearchLng(lngStr);
          }
        }}
      />
    </div>
  );
};

export default SafetyOpsPage;
