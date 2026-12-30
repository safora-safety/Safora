import { apiClient } from './apiClient';
import { Journey, ApiResponse } from '@safora/shared-types';

export interface StartJourneyPayload {
  origin: { latitude: number; longitude: number };
  destination?: { latitude: number; longitude: number } | null;
  planned_route?: [number, number][];
  expected_duration_minutes?: number;
  trusted_contact_ids?: (string | number)[];
  type?: 'safe_walk' | 'walk_with_me';
  mode?: 'walk' | 'bicycle' | 'bike' | 'scooter' | 'car';
}

export class JourneyService {
  /**
   * Start a new Safe Walk journey session
   */
  static async startJourney(payload: StartJourneyPayload): Promise<Journey> {
    const res = await apiClient.post<
      ApiResponse<{ journey: Journey }> & { journey: Journey }
    >('/journeys/start', payload);
    const journey = res.data.journey || (res.data as any).data?.journey;
    if (!journey) {
      throw new Error(
        'Failed to start Safe Walk journey: invalid server response',
      );
    }
    return journey;
  }

  /**
   * Send live GPS breadcrumb update & check corridor compliance
   */
  static async updateLocation(
    journeyId: string | number,
    coords: {
      latitude: number;
      longitude: number;
      speed?: number;
      heading?: number;
    },
  ): Promise<{
    status: string;
    deviationMeters?: number;
    isDeviated: boolean;
  }> {
    try {
      const res = await apiClient.patch<
        ApiResponse<{ status: string; deviationMeters?: number }> & {
          status: string;
          deviationMeters?: number;
        }
      >(`/journeys/${journeyId}/location`, coords);

      const status =
        res.data.status || (res.data as any).data?.status || 'active';
      const deviationMeters =
        res.data.deviationMeters ??
        (res.data as any).data?.deviationMeters ??
        0;

      return {
        status,
        deviationMeters,
        isDeviated: status === 'deviated',
      };
    } catch {
      return { status: 'active', deviationMeters: 0, isDeviated: false };
    }
  }

  /**
   * End and complete Safe Walk journey upon safe arrival
   */
  static async completeJourney(journeyId: string | number): Promise<void> {
    try {
      await apiClient.patch(`/journeys/${journeyId}/complete`);
    } catch (firstErr) {
      console.warn(
        `[JourneyService] completeJourney(${journeyId}) failed, retrying once:`,
        firstErr,
      );
      await new Promise<void>(resolve => setTimeout(resolve, 500));
      try {
        await apiClient.patch(`/journeys/${journeyId}/complete`);
      } catch (retryErr) {
        console.warn(
          `[JourneyService] completeJourney(${journeyId}) retry failed:`,
          retryErr,
        );
        throw retryErr;
      }
    }
  }

  /**
   * Cancel an active Safe Walk session
   */
  static async cancelJourney(journeyId: string | number): Promise<void> {
    try {
      await apiClient.patch(`/journeys/${journeyId}/cancel`);
    } catch (firstErr) {
      console.warn(
        `[JourneyService] cancelJourney(${journeyId}) failed, retrying once:`,
        firstErr,
      );
      await new Promise<void>(resolve => setTimeout(resolve, 500));
      try {
        await apiClient.patch(`/journeys/${journeyId}/cancel`);
      } catch (retryErr) {
        console.warn(
          `[JourneyService] cancelJourney(${journeyId}) retry failed:`,
          retryErr,
        );
        throw retryErr;
      }
    }
  }

  /**
   * Confirm walker is safe following a deviation alert (V1 Task 2.5 / 3.8)
   */
  static async confirmSafe(journeyId: string | number): Promise<void> {
    try {
      await apiClient.post(`/journeys/${journeyId}/confirm-safe`);
    } catch (err) {
      console.warn('[JourneyService] confirmSafe failed:', err);
    }
  }

  /**
   * Fetch active escorting journey for current user (as a guardian).
   * Throws on transient network/server errors so callers never mistake an outage for "walk ended".
   */
  static async getActiveEscortStrict(
    journeyId?: string | number,
  ): Promise<any | null> {
    const query =
      journeyId != null && String(journeyId).trim() !== ''
        ? `?journeyId=${encodeURIComponent(String(journeyId))}`
        : '';
    const res = await apiClient.get<
      ApiResponse<{ escort: any }> & { escort: any }
    >(`/journeys/escorting${query}`);
    return res.data.escort ?? (res.data as any).data?.escort ?? null;
  }

  /**
   * Fetch active escorting journey for current user (as a guardian)
   */
  static async getActiveEscort(
    journeyId?: string | number,
  ): Promise<any | null> {
    try {
      return await JourneyService.getActiveEscortStrict(journeyId);
    } catch {
      return null;
    }
  }

  /**
   * TRK-10: Send low-battery warning telemetry for an active journey.
   */
  static async reportBatteryWarning(
    journeyId: string | number,
    payload: {
      batteryLevel: number;
      cancelled?: boolean;
      latitude?: number;
      longitude?: number;
    },
  ): Promise<void> {
    await apiClient.post(`/journeys/${journeyId}/battery-warning`, payload);
  }

  /**
   * Delete a journey session
   */
  static async deleteJourney(journeyId: string | number): Promise<void> {
    try {
      await apiClient.delete(`/journeys/${journeyId}`);
    } catch {
      // Offline fallback
    }
  }
}
