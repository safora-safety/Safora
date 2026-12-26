export interface PickedAvatarAsset {
  uri: string;
  type?: string;
  fileName?: string;
  fileSize?: number;
}

export const MAX_AVATAR_BYTES = 1 * 1024 * 1024; // 1 MB (matches backend avatarUploadMiddleware)

/**
 * Safely opens the native photo library via react-native-image-picker.
 * Uses a guarded dynamic require so Jest tests without native mocks never crash.
 */
export async function pickAvatarFromLibrary(): Promise<
  | { status: 'picked'; asset: PickedAvatarAsset }
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
> {
  let imagePicker: any;
  try {
    imagePicker = require('react-native-image-picker');
  } catch {
    return {
      status: 'error',
      message: 'Photo picker is unavailable on this device.',
    };
  }

  const launchImageLibrary = imagePicker?.launchImageLibrary;
  if (typeof launchImageLibrary !== 'function') {
    return {
      status: 'error',
      message: 'Photo library module is not available right now.',
    };
  }

  try {
    const result = await launchImageLibrary({
      mediaType: 'photo',
      quality: 0.6,
      maxWidth: 512,
      maxHeight: 512,
      selectionLimit: 1,
    });

    if (result?.didCancel) {
      return { status: 'cancelled' };
    }

    if (result?.errorCode) {
      return {
        status: 'error',
        message:
          result?.errorMessage ||
          (result.errorCode === 'permission'
            ? 'Please allow photo library permission in Settings to choose a profile photo.'
            : 'Could not select image from library.'),
      };
    }

    const first = Array.isArray(result?.assets) ? result.assets[0] : null;
    if (!first?.uri) {
      return { status: 'cancelled' };
    }

    if (
      typeof first.fileSize === 'number' &&
      first.fileSize > MAX_AVATAR_BYTES
    ) {
      return {
        status: 'error',
        message: 'Image is too large. Please pick a photo smaller than 1 MB.',
      };
    }

    return {
      status: 'picked',
      asset: {
        uri: first.uri,
        type: first.type || 'image/jpeg',
        fileName: first.fileName || `avatar_${Date.now()}.jpg`,
        fileSize: first.fileSize,
      },
    };
  } catch (err: any) {
    return {
      status: 'error',
      message: err?.message || 'Unable to open photo library.',
    };
  }
}

export function formatDeletionDate(iso?: string | null): string {
  if (!iso) {
    return 'in 7 days';
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return 'in 7 days';
  }
  try {
    return parsed.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}
