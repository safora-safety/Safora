import { apiClient } from './apiClient';
import { SafetyCheckin, ScheduledWalk } from '@safora/shared-types';

export class CheckinService {
  static async listCheckins(): Promise<SafetyCheckin[]> {
    const res = await apiClient.get<{
      success: boolean;
      checkins: SafetyCheckin[];
    }>('/checkins');
    return res.data.checkins || [];
  }

  static async startCheckin(payload: {
    reason?: string;
    durationMinutes: number;
    contactIds?: (string | number)[];
  }): Promise<SafetyCheckin> {
    const res = await apiClient.post<{
      success: boolean;
      checkin: SafetyCheckin;
    }>('/checkins', payload);
    return res.data.checkin;
  }

  static async confirmOk(checkinId: string | number): Promise<SafetyCheckin> {
    const res = await apiClient.post<{
      success: boolean;
      checkin: SafetyCheckin;
    }>(`/checkins/${checkinId}/ok`);
    return res.data.checkin;
  }

  static async extendCheckin(
    checkinId: string | number,
  ): Promise<SafetyCheckin> {
    const res = await apiClient.post<{
      success: boolean;
      checkin: SafetyCheckin;
    }>(`/checkins/${checkinId}/extend`);
    return res.data.checkin;
  }

  static async cancelCheckin(checkinId: string | number): Promise<void> {
    await apiClient.delete(`/checkins/${checkinId}`);
  }

  static async listScheduledWalks(): Promise<ScheduledWalk[]> {
    const res = await apiClient.get<{
      success: boolean;
      scheduledWalks: ScheduledWalk[];
    }>('/scheduled-walks');
    return res.data.scheduledWalks || [];
  }

  static async createScheduledWalk(payload: {
    destinationLat?: number | null;
    destinationLng?: number | null;
    destinationLabel?: string | null;
    dayOfWeek: number[];
    timeOfDay: string;
    active?: boolean;
  }): Promise<ScheduledWalk> {
    const res = await apiClient.post<{
      success: boolean;
      scheduledWalk: ScheduledWalk;
    }>('/scheduled-walks', payload);
    return res.data.scheduledWalk;
  }

  static async updateScheduledWalk(
    id: string | number,
    payload: Partial<{
      destinationLat: number | null;
      destinationLng: number | null;
      destinationLabel: string | null;
      dayOfWeek: number[];
      timeOfDay: string;
      active: boolean;
    }>,
  ): Promise<ScheduledWalk> {
    const res = await apiClient.patch<{
      success: boolean;
      scheduledWalk: ScheduledWalk;
    }>(`/scheduled-walks/${id}`, payload);
    return res.data.scheduledWalk;
  }

  static async deleteScheduledWalk(id: string | number): Promise<void> {
    await apiClient.delete(`/scheduled-walks/${id}`);
  }
}
