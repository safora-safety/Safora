import { MedicalCardData } from '@safora/shared-types';
import { apiClient } from './apiClient';

export class MedicalCardService {
  static async getMyCard(): Promise<MedicalCardData | null> {
    const res = await apiClient.get<{
      success: boolean;
      card: MedicalCardData | null;
    }>('/medical-card');
    return res.data.card ?? null;
  }

  static async saveMyCard(card: MedicalCardData): Promise<MedicalCardData> {
    const res = await apiClient.put<{
      success: boolean;
      card: MedicalCardData;
    }>('/medical-card', {
      bloodGroup: card.bloodGroup ?? null,
      allergies: card.allergies ?? null,
      conditions: card.conditions ?? null,
      medications: card.medications ?? null,
      notes: card.notes ?? null,
    });
    return res.data.card;
  }

  static async deleteMyCard(): Promise<boolean> {
    const res = await apiClient.delete<{ success: boolean; deleted: boolean }>(
      '/medical-card',
    );
    return Boolean(res.data.deleted);
  }

  static async getSosMedicalCard(
    sosId: string | number,
  ): Promise<{ card: MedicalCardData | null; subjectName: string }> {
    const res = await apiClient.get<{
      success: boolean;
      card: MedicalCardData | null;
      subjectName: string;
    }>(`/sos/${sosId}/medical-card`);
    return {
      card: res.data.card ?? null,
      subjectName: res.data.subjectName || 'Safora user',
    };
  }
}
