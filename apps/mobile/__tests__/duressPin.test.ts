import * as Keychain from 'react-native-keychain';
import {
  clearDuressPin,
  getDuressPin,
  isTrivialPin,
  setDuressPin,
} from '../src/services/duressPinService';

describe('duressPinService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('isTrivialPin', () => {
    it.each([
      '0000',
      '1111',
      '9999',
      '111111',
      '1234',
      '4321',
      '12345',
      '65432',
      '012345',
      '987654',
      '123',
      '12',
      '1234567',
      '12ab',
      'abcd',
      '',
    ])('rejects trivial or invalid PIN "%s"', pin => {
      expect(isTrivialPin(pin)).toBe(true);
    });

    it.each(['5829', '73914', '804625'])('accepts strong PIN "%s"', pin => {
      expect(isTrivialPin(pin)).toBe(false);
    });
  });

  describe('Keychain persistence', () => {
    it('rejects trivial PINs without calling Keychain', async () => {
      const res = await setDuressPin('9999');
      expect(res.success).toBe(false);
      expect(res.error).toBeTruthy();
      expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
    });

    it('stores a valid PIN in Keychain under safora_duress_pin service', async () => {
      const res = await setDuressPin('5829');
      expect(res.success).toBe(true);
      expect(Keychain.setGenericPassword).toHaveBeenCalledWith(
        'duress_pin',
        '5829',
        expect.objectContaining({ service: 'safora_duress_pin' }),
      );
    });

    it('retrieves stored PIN from Keychain and returns null when empty or errored', async () => {
      (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({
        username: 'duress_pin',
        password: '5829',
      });
      await expect(getDuressPin()).resolves.toBe('5829');

      (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce(false);
      await expect(getDuressPin()).resolves.toBeNull();

      (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(
        new Error('Keychain unavailable'),
      );
      await expect(getDuressPin()).resolves.toBeNull();
    });

    it('clears stored PIN from Keychain', async () => {
      await clearDuressPin();
      expect(Keychain.resetGenericPassword).toHaveBeenCalledWith({
        service: 'safora_duress_pin',
      });
    });
  });
});
