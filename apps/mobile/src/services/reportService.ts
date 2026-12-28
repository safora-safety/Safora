import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient } from './apiClient';
import {
  HazardReport,
  HazardCategory,
  SafetyScoreResponse,
  ApiResponse,
} from '@safora/shared-types';

export interface CreateReportPayload {
  category: HazardCategory;
  title: string;
  description?: string;
  severity: number;
  latitude: number;
  longitude: number;
  photo_url?: string | null;
  /** @deprecated Backend strips this; kept optional for caller compatibility. */
  photo_urls?: string[];
  showReporterName?: boolean;
  /** @deprecated Backend strips this; kept optional for caller compatibility. */
  is_anonymous?: boolean;
  exif?: Record<string, any> | null;
}

const ALL_HAZARDS_CACHE_KEY = '@safora_cached_all_hazards';
const NEARBY_HAZARDS_CACHE_KEY = '@safora_cached_nearby_hazards';
const PENDING_REPORTS_KEY = '@safora_offline_pending_reports';

interface QueuedReportEntry extends CreateReportPayload {
  _localId?: string;
  _retryCount?: number;
}

let isSyncingReports = false;

export class ReportService {
  /**
   * Fetch all active community hazard reports across the entire city and map
   */
  static async getAll(limit = 500): Promise<HazardReport[]> {
    try {
      const res = await apiClient.get<
        ApiResponse<{ reports: HazardReport[] }> & { reports: HazardReport[] }
      >(`/reports?limit=${limit}&status=active`, {
        timeout: 6000,
      });

      const reports = res.data.reports || (res.data as any).data?.reports;
      if (Array.isArray(reports)) {
        await AsyncStorage.setItem(ALL_HAZARDS_CACHE_KEY, JSON.stringify(reports));
        return reports;
      }
    } catch {
      // Fallback handled below
    }

    try {
      const cached = await AsyncStorage.getItem(ALL_HAZARDS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {}

    return [];
  }

  /**
   * Fetch nearby hazard reports with offline AsyncStorage persistence
   */
  static async getNearby(
    lat = 30.3165,
    lng = 78.0322,
    radius = 50000,
    limit = 500,
  ): Promise<HazardReport[]> {
    try {
      const res = await apiClient.get<
        ApiResponse<{ reports: HazardReport[] }> & { reports: HazardReport[] }
      >(
        `/reports/nearby?lat=${lat}&lng=${lng}&radius=${radius}&limit=${limit}`,
        {
          timeout: 5000,
        },
      );

      const reports = res.data.reports || (res.data as any).data?.reports;
      if (Array.isArray(reports)) {
        // Cache to local system storage for offline usage
        await AsyncStorage.setItem(NEARBY_HAZARDS_CACHE_KEY, JSON.stringify(reports));
        return reports;
      }
    } catch {
      // Network failed or timed out: fall back to local AsyncStorage cache
    }

    try {
      const cached = await AsyncStorage.getItem(NEARBY_HAZARDS_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Fall through to empty array
    }

    return [];
  }

  static async createReport(
    payload: CreateReportPayload,
  ): Promise<HazardReport> {
    return this.create(payload);
  }

  /**
   * Submit a new hazard report with offline queueing support
   */
  static async create(payload: CreateReportPayload): Promise<HazardReport> {
    const effectiveShowReporterName =
      payload.category === 'harassment'
        ? false
        : Boolean(payload.showReporterName);
    const {
      photo_urls: _dropPhotoUrls,
      is_anonymous: _dropIsAnon,
      ...wirePayload
    } = payload;
    const requestPayload: CreateReportPayload = {
      ...wirePayload,
      showReporterName: effectiveShowReporterName,
    };
    try {
      const res = await apiClient.post<
        ApiResponse<{ report: HazardReport }> & { report: HazardReport }
      >('/reports', requestPayload, { timeout: 20000 });
      const report = res.data.report || (res.data as any).data?.report;

      // Update local caches with newly created report
      if (report && report.id != null) {
        for (const cacheKey of [ALL_HAZARDS_CACHE_KEY, NEARBY_HAZARDS_CACHE_KEY]) {
          try {
            const cached = await AsyncStorage.getItem(cacheKey);
            const parsed = cached ? JSON.parse(cached) : [];
            const list: HazardReport[] = Array.isArray(parsed) ? parsed : [];
            await AsyncStorage.setItem(
              cacheKey,
              JSON.stringify([report, ...list]),
            );
          } catch {}
        }
      }

      return report;
    } catch (err: any) {
      const status = err?.response?.status;
      const isRetryableOffline =
        !err?.response ||
        (typeof status === 'number' && status >= 500) ||
        err?.code === 'ECONNABORTED';
      if (!isRetryableOffline) {
        throw err;
      }
      // Save locally in offline cache
      const uniqueLocalId = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const localReport: HazardReport = {
        id: uniqueLocalId,
        category: payload.category,
        title: payload.title,
        description: payload.description,
        severity: payload.severity,
        latitude: payload.latitude,
        longitude: payload.longitude,
        photoUrl: payload.photo_url,
        confirmationsCount: 1,
        status: 'active',
        createdAt: new Date().toISOString(),
      };

      try {
        for (const cacheKey of [ALL_HAZARDS_CACHE_KEY, NEARBY_HAZARDS_CACHE_KEY]) {
          const cached = await AsyncStorage.getItem(cacheKey);
          let list: HazardReport[] = [];
          if (cached) {
            try {
              const parsed = JSON.parse(cached);
              if (Array.isArray(parsed)) list = parsed;
            } catch {
              list = [];
            }
          }
          await AsyncStorage.setItem(
            cacheKey,
            JSON.stringify([localReport, ...list]),
          );
        }

        const pending = await AsyncStorage.getItem(PENDING_REPORTS_KEY);
        let pendingList: QueuedReportEntry[] = [];
        if (pending) {
          try {
            const parsed = JSON.parse(pending);
            if (Array.isArray(parsed)) pendingList = parsed;
          } catch {
            pendingList = [];
          }
        }
        const entry: QueuedReportEntry = {
          ...requestPayload,
          _localId: uniqueLocalId,
          _retryCount: 0,
        };
        await AsyncStorage.setItem(
          PENDING_REPORTS_KEY,
          JSON.stringify([...pendingList, entry]),
        );
      } catch {}

      return localReport;
    }
  }

  /**
   * Get the count of offline hazard reports waiting to be synced
   */
  static async getPendingCount(): Promise<number> {
    try {
      const pending = await AsyncStorage.getItem(PENDING_REPORTS_KEY);
      if (!pending) return 0;
      const list = JSON.parse(pending);
      return Array.isArray(list) ? list.length : 0;
    } catch {
      return 0;
    }
  }

  /**
   * Manually sync all queued offline hazard reports with the backend server
   */
  static async syncPendingReports(): Promise<{
    synced: number;
    remaining: number;
  }> {
    if (isSyncingReports) {
      return { synced: 0, remaining: await this.getPendingCount() };
    }
    isSyncingReports = true;
    try {
      const pending = await AsyncStorage.getItem(PENDING_REPORTS_KEY);
      if (!pending) return { synced: 0, remaining: 0 };

      let snapshot: QueuedReportEntry[];
      try {
        const parsed = JSON.parse(pending);
        if (!Array.isArray(parsed)) {
          console.warn(
            '[ReportService] Corrupt pending reports queue; resetting',
          );
          await AsyncStorage.removeItem(PENDING_REPORTS_KEY);
          return { synced: 0, remaining: 0 };
        }
        snapshot = parsed;
      } catch (parseErr) {
        console.warn(
          '[ReportService] Failed to parse pending reports queue; resetting:',
          parseErr,
        );
        await AsyncStorage.removeItem(PENDING_REPORTS_KEY);
        return { synced: 0, remaining: 0 };
      }

      if (snapshot.length === 0) return { synced: 0, remaining: 0 };

      // Ensure every queued entry has a stable unique _localId (never index-based)
      let assignedMissingIds = false;
      snapshot = snapshot.map(entry => {
        if (entry._localId && typeof entry._localId === 'string') {
          return entry;
        }
        assignedMissingIds = true;
        return {
          ...entry,
          _localId: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        };
      });
      if (assignedMissingIds) {
        await AsyncStorage.setItem(
          PENDING_REPORTS_KEY,
          JSON.stringify(snapshot),
        );
      }

      const processedIds = new Set<string>();
      const syncedReports: HazardReport[] = [];
      const failedRetryMap = new Map<string, number>();
      const permanentDropIds = new Set<string>();
      let synced = 0;

      for (let i = 0; i < snapshot.length; i++) {
        const item = snapshot[i];
        const key = item._localId!;
        const {
          _localId,
          _retryCount,
          photo_urls: _dropPhotoUrls,
          is_anonymous: _dropIsAnon,
          ...payload
        } = item;
        try {
          const res = await apiClient.post<
            ApiResponse<{ report: HazardReport }> & { report: HazardReport }
          >('/reports', payload, { timeout: 20000 });
          const created = res.data?.report || (res.data as any)?.data?.report;
          if (created) {
            synced++;
            processedIds.add(key);
            syncedReports.push(created);
          } else {
            // Keep transient unexpected response for retry rather than silently dropping
            failedRetryMap.set(key, (_retryCount || 0) + 1);
          }
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 401) {
            console.warn(
              '[ReportService] Stopping offline report flush (HTTP 401 — re-login required):',
              item.title,
            );
            break;
          } else if (
            status === 400 ||
            status === 403 ||
            status === 413 ||
            status === 422
          ) {
            console.warn(
              `[ReportService] Dropping permanently rejected offline report (HTTP ${status}):`,
              item.title,
            );
            permanentDropIds.add(key);
          } else {
            // Keep retryable transient offline / 5xx errors in queue
            const nextRetries = (_retryCount || 0) + 1;
            failedRetryMap.set(key, nextRetries);
          }
        }
      }

      // Re-read queue so reports added while flushing are never overwritten
      const latestRaw = await AsyncStorage.getItem(PENDING_REPORTS_KEY);
      let latestList: QueuedReportEntry[] = [];
      if (latestRaw) {
        try {
          const parsed = JSON.parse(latestRaw);
          if (Array.isArray(parsed)) latestList = parsed;
        } catch {
          latestList = snapshot;
        }
      }

      const nextQueue: QueuedReportEntry[] = [];
      for (let i = 0; i < latestList.length; i++) {
        const entry = latestList[i];
        const key = entry._localId;
        if (key && (processedIds.has(key) || permanentDropIds.has(key))) {
          continue;
        }
        if (key && failedRetryMap.has(key)) {
          nextQueue.push({ ...entry, _retryCount: failedRetryMap.get(key) });
        } else {
          nextQueue.push(
            entry._localId
              ? entry
              : {
                  ...entry,
                  _localId: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                },
          );
        }
      }

      await AsyncStorage.setItem(
        PENDING_REPORTS_KEY,
        JSON.stringify(nextQueue),
      );

      // Merge synced real reports into both caches and remove synced/dropped offline stubs
      if (processedIds.size > 0 || permanentDropIds.size > 0) {
        for (const cacheKey of [ALL_HAZARDS_CACHE_KEY, NEARBY_HAZARDS_CACHE_KEY]) {
          try {
            const cachedRaw = await AsyncStorage.getItem(cacheKey);
            const cachedList = cachedRaw ? JSON.parse(cachedRaw) : [];
            const baseList: any[] = Array.isArray(cachedList) ? cachedList : [];
            const filteredCache = baseList.filter(
              (r: any) =>
                !r ||
                r.id == null ||
                (!processedIds.has(String(r.id)) &&
                  !permanentDropIds.has(String(r.id))),
            );
            const existingIds = new Set(
              filteredCache
                .filter((r: any) => r && r.id != null)
                .map((r: any) => String(r.id)),
            );
            const toPrepend = syncedReports.filter(
              sr => sr && sr.id != null && !existingIds.has(String(sr.id)),
            );
            await AsyncStorage.setItem(
              cacheKey,
              JSON.stringify([...toPrepend, ...filteredCache]),
            );
          } catch {}
        }
      }

      return { synced, remaining: nextQueue.length };
    } catch {
      return { synced: 0, remaining: 0 };
    } finally {
      isSyncingReports = false;
    }
  }

  /**
   * Upvote / Confirm or vote cleared on an existing hazard
   */
  static async confirm(
    reportId: string | number,
    vote: 'present' | 'cleared' = 'present',
  ): Promise<{
    confirmationsCount: number;
    alreadyConfirmed: boolean;
    vote: 'present' | 'cleared';
    clearedCount: number;
    autoResolved: boolean;
  }> {
    try {
      const res = await apiClient.patch<
        ApiResponse<{
          confirmationsCount: number;
          confirmations_count?: number;
          alreadyConfirmed?: boolean;
          vote?: 'present' | 'cleared';
          clearedCount?: number;
          autoResolved?: boolean;
        }> & {
          confirmationsCount?: number;
          confirmations_count?: number;
          alreadyConfirmed?: boolean;
          vote?: 'present' | 'cleared';
          clearedCount?: number;
          autoResolved?: boolean;
        }
      >(`/reports/${reportId}/confirm`, { vote });
      const payload: any = res.data;
      const count =
        payload?.confirmationsCount ??
        payload?.confirmations_count ??
        payload?.data?.confirmationsCount ??
        payload?.data?.confirmations_count;
      if (
        count === undefined ||
        count === null ||
        !Number.isFinite(Number(count))
      ) {
        throw new Error('Invalid confirmation response from server');
      }
      return {
        confirmationsCount: Number(count),
        alreadyConfirmed: Boolean(
          payload?.alreadyConfirmed ?? payload?.data?.alreadyConfirmed,
        ),
        vote: (payload?.vote ?? payload?.data?.vote ?? vote) as
          'present' | 'cleared',
        clearedCount: Number(
          payload?.clearedCount ?? payload?.data?.clearedCount ?? 0,
        ),
        autoResolved: Boolean(
          payload?.autoResolved ?? payload?.data?.autoResolved,
        ),
      };
    } catch (err: any) {
      const serverMessage = err?.response?.data?.message;
      if (
        typeof serverMessage === 'string' &&
        serverMessage.trim().length > 0
      ) {
        throw new Error(serverMessage.trim());
      }
      throw err;
    }
  }

  /**
   * Calculate real-time safety score at coordinates
   */
  static async getSafetyScore(
    lat = 30.3165,
    lng = 78.0322,
  ): Promise<SafetyScoreResponse> {
    const res = await apiClient.get<
      ApiResponse<SafetyScoreResponse> & SafetyScoreResponse
    >(`/reports/safety-score?lat=${lat}&lng=${lng}`);
    const data =
      res.data.safetyScore !== undefined ? res.data : (res.data as any).data;
    if (!data || typeof data.safetyScore !== 'number') {
      throw new Error('Invalid safety score response');
    }
    return data;
  }

  /**
   * Upload hazard evidence photo to Cloudinary (returns URL plus optional EXIF metadata)
   */
  static async uploadPhotoWithExif(
    uri: string,
    filename = 'hazard.jpg',
  ): Promise<{ photoUrl: string; exif: Record<string, any> | null }> {
    const lowerTarget = `${filename} ${uri}`.toLowerCase();
    const mimeType = /\.png(\?|$|\s)/.test(lowerTarget)
      ? 'image/png'
      : /\.webp(\?|$|\s)/.test(lowerTarget)
        ? 'image/webp'
        : 'image/jpeg';
    const formData = new FormData();
    formData.append('photo', {
      uri,
      name: filename,
      type: mimeType,
    } as any);

    const res = await apiClient.post<
      ApiResponse<{ photoUrl: string; exif?: Record<string, any> | null }>
    >('/reports/upload-photo', formData);
    const body: any = res.data || {};
    const url = body.photoUrl || body.data?.photoUrl;
    if (!url || typeof url !== 'string') {
      throw new Error('Photo upload failed: missing URL in server response');
    }
    const exif = body.exif ?? body.data?.exif ?? null;
    return { photoUrl: url, exif };
  }

  /**
   * Upload hazard evidence photo to Cloudinary
   */
  static async uploadPhoto(
    uri: string,
    filename = 'hazard.jpg',
  ): Promise<string> {
    const { photoUrl } = await ReportService.uploadPhotoWithExif(uri, filename);
    return photoUrl;
  }

  /**
   * Fetch DBSCAN density clusters for heatmap visualization
   */
  static async getClusters(eps = 0.003, minPoints = 2): Promise<any[]> {
    try {
      const res = await apiClient.get<
        ApiResponse<{ clusters: any[] }> & { clusters: any[] }
      >(`/reports/clusters?eps=${eps}&min_points=${minPoints}`);
      return res.data.clusters || (res.data as any).data?.clusters || [];
    } catch {
      return [];
    }
  }
}
