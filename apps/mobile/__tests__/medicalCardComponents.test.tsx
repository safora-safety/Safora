import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { MedicalNotesCard } from '../src/components/profile/MedicalNotesCard';
import { MedicalCardService } from '../src/services/medicalCardService';
import { apiClient } from '../src/services/apiClient';

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    colors: {
      backgroundCard: '#0D111D',
      border: '#1E293B',
      primary: '#6366F1',
      textSecondary: '#94A3B8',
    },
  }),
}));

describe('Phase 6 — MedicalCardService & MedicalNotesCard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('renders ENCRYPTED badge and allergies summary when encrypted card is set', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <MedicalNotesCard
          bloodGroup="O+"
          allergies="Penicillin"
          emergencyNotes="Inhaler in bag"
          isEncrypted
          onPressUpdate={() => {}}
        />,
      );
    });
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('ENCRYPTED');
    expect(text).toContain('Blood: O+');
    expect(text).toContain('Allergies: Penicillin');
  });

  test('MedicalCardService calls owner & SOS-scoped endpoints', async () => {
    const getSpy = jest
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({ data: { success: true, card: { bloodGroup: 'A+' } } } as any)
      .mockResolvedValueOnce({
        data: { success: true, card: { bloodGroup: 'B-' }, subjectName: 'Meera' },
      } as any);
    const putSpy = jest
      .spyOn(apiClient, 'put')
      .mockResolvedValueOnce({ data: { success: true, card: { bloodGroup: 'O-' } } } as any);
    const delSpy = jest
      .spyOn(apiClient, 'delete')
      .mockResolvedValueOnce({ data: { success: true, deleted: true } } as any);

    expect(await MedicalCardService.getMyCard()).toEqual({ bloodGroup: 'A+' });
    expect(getSpy).toHaveBeenCalledWith('/medical-card');

    expect(await MedicalCardService.saveMyCard({ bloodGroup: 'O-' })).toEqual({
      bloodGroup: 'O-',
    });
    expect(putSpy).toHaveBeenCalledWith('/medical-card', {
      bloodGroup: 'O-',
      allergies: null,
      conditions: null,
      medications: null,
      notes: null,
    });

    expect(await MedicalCardService.getSosMedicalCard(700)).toEqual({
      card: { bloodGroup: 'B-' },
      subjectName: 'Meera',
    });
    expect(getSpy).toHaveBeenCalledWith('/sos/700/medical-card');

    expect(await MedicalCardService.deleteMyCard()).toBe(true);
    expect(delSpy).toHaveBeenCalledWith('/medical-card');
  });
});
