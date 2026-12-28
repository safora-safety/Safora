import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  ChatContact,
  ChatMessage,
  ChatThread,
  ChatThreadKind,
} from '@safora/shared-types';
import { apiClient } from './apiClient';

const OFFLINE_QUEUE_KEY = '@safora_chat_offline_queue';
let isFlushingOfflineQueue = false;
let enqueueOfflineChain: Promise<void> = Promise.resolve();
export const MAX_CHAT_IMAGE_BYTES = 500 * 1024;
export const MAX_CHAT_VOICE_BYTES = 1024 * 1024;

export interface QueuedChatMessage {
  threadId: string;
  clientId: string;
  kind: 'text' | 'quick';
  body: string;
  createdAt: string;
}

export function generateClientUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface ChatMediaAssetInput {
  uri: string;
  mimeType: string;
  fileName?: string;
  bytes: number;
  seconds?: number;
  caption?: string;
  clientId?: string;
}

export function validateChatMediaAsset(params: {
  mimeType: string;
  bytes: number;
  seconds?: number;
}): { ok: boolean; error?: string } {
  const mime = (params.mimeType || '').toLowerCase();
  const isImage =
    mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp';
  const isVoice =
    mime === 'audio/aac' ||
    mime === 'audio/ogg' ||
    mime === 'audio/m4a' ||
    mime === 'audio/mp4' ||
    mime === 'audio/x-m4a';

  if (!isImage && !isVoice) {
    return {
      ok: false,
      error: 'Allowed files: JPEG/PNG/WEBP images or AAC/OGG/M4A voice notes.',
    };
  }
  if (isImage && params.bytes > MAX_CHAT_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Images must be 500 KB or smaller. Please compress and try again.',
    };
  }
  if (isVoice && params.bytes > MAX_CHAT_VOICE_BYTES) {
    return {
      ok: false,
      error: 'Voice notes must be 1 MB or smaller.',
    };
  }
  if (isVoice && params.seconds != null && params.seconds > 120) {
    return {
      ok: false,
      error: 'Voice notes cannot exceed 2 minutes.',
    };
  }
  return { ok: true };
}

export class ChatService {
  static async listContacts(): Promise<ChatContact[]> {
    const res = await apiClient.get<{
      success: boolean;
      contacts: ChatContact[];
    }>('/contacts');
    return res.data.contacts || [];
  }

  static async requestContact(userId: number): Promise<void> {
    await apiClient.post(`/contacts/${userId}/request`);
  }

  static async acceptContact(userId: number): Promise<{ mutual: boolean }> {
    const res = await apiClient.post<{ success: boolean; mutual: boolean }>(
      `/contacts/${userId}/accept`,
    );
    return { mutual: Boolean(res.data.mutual) };
  }

  static async blockContact(userId: number): Promise<void> {
    await apiClient.post(`/contacts/${userId}/block`);
  }

  static async openThread(params: {
    kind: ChatThreadKind;
    refId?: number;
    peerUserId?: number;
  }): Promise<ChatThread> {
    const res = await apiClient.post<{ success: boolean; thread: ChatThread }>(
      '/threads/open',
      params,
    );
    return res.data.thread;
  }

  static async getMessages(threadId: string, limit = 100): Promise<ChatMessage[]> {
    const res = await apiClient.get<{
      success: boolean;
      messages: ChatMessage[];
    }>(`/threads/${threadId}/messages?limit=${limit}`);
    return res.data.messages || [];
  }

  static async sendMessage(params: {
    threadId: string;
    body: string;
    kind?: 'text' | 'quick';
    clientId?: string;
  }): Promise<ChatMessage> {
    const clientId = params.clientId || generateClientUuid();
    const res = await apiClient.post<{
      success: boolean;
      message: ChatMessage;
    }>(`/threads/${params.threadId}/messages`, {
      clientId,
      kind: params.kind || 'text',
      body: params.body.trim(),
    });
    return res.data.message;
  }

  static async markRead(threadId: string): Promise<void> {
    await apiClient.post(`/threads/${threadId}/read`).catch(() => {});
  }

  static async setMuted(threadId: string, muted: boolean): Promise<void> {
    await apiClient.patch(`/threads/${threadId}/mute`, { muted });
  }

  static async reportMessage(messageId: number, reason: string): Promise<void> {
    await apiClient.post(`/threads/messages/${messageId}/report`, { reason });
  }

  static async deleteMessage(messageId: number): Promise<void> {
    await apiClient.delete(`/threads/messages/${messageId}`);
  }

  /**
   * CHT-3: Upload an image or voice note to a chat thread after client-side validation.
   */
  static async uploadChatMedia(
    threadId: string,
    asset: ChatMediaAssetInput,
  ): Promise<ChatMessage> {
    const check = validateChatMediaAsset({
      mimeType: asset.mimeType,
      bytes: asset.bytes,
      seconds: asset.seconds,
    });
    if (!check.ok) {
      throw new Error(check.error || 'Unsupported chat media asset.');
    }

    const clientId = asset.clientId || generateClientUuid();
    const formData = new FormData();
    const fallbackExt = (asset.mimeType.split('/')[1] || 'bin').replace(
      /[^a-z0-9]/gi,
      '',
    );
    formData.append('media', {
      uri: asset.uri,
      type: asset.mimeType,
      name: asset.fileName || `chat_media_${Date.now()}.${fallbackExt}`,
    } as any);
    formData.append('clientId', clientId);
    if (asset.seconds != null && Number.isFinite(asset.seconds)) {
      formData.append('seconds', String(Math.round(asset.seconds)));
    }
    if (asset.caption && asset.caption.trim()) {
      formData.append('caption', asset.caption.trim().slice(0, 200));
    }

    const res = await apiClient.post<{
      success: boolean;
      message: ChatMessage;
    }>(`/threads/${threadId}/media`, formData);
    return res.data.message;
  }

  static enqueueOffline(item: QueuedChatMessage): Promise<void> {
    enqueueOfflineChain = enqueueOfflineChain
      .then(async () => {
        try {
          const raw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
          const list: QueuedChatMessage[] = raw ? JSON.parse(raw) : [];
          if (!list.some(m => m.clientId === item.clientId)) {
            list.push(item);
          }
          await AsyncStorage.setItem(
            OFFLINE_QUEUE_KEY,
            JSON.stringify(list.slice(-50)),
          );
        } catch {
          // Ignore storage error
        }
      })
      .catch(() => {});
    return enqueueOfflineChain;
  }

  static async flushOfflineQueue(): Promise<number> {
    if (isFlushingOfflineQueue) return 0;
    isFlushingOfflineQueue = true;
    try {
      const raw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
      const list: QueuedChatMessage[] = raw ? JSON.parse(raw) : [];
      if (list.length === 0) return 0;

      const attemptedIds = new Set<string>(list.map(m => m.clientId));
      const retryItems: QueuedChatMessage[] = [];
      let sent = 0;
      let stoppedOnAuth = false;
      for (const item of list) {
        if (stoppedOnAuth) {
          retryItems.push(item);
          continue;
        }
        try {
          await ChatService.sendMessage(item);
          sent++;
        } catch (err: any) {
          const status = err?.response?.status;
          if (status === 401) {
            stoppedOnAuth = true;
            retryItems.push(item);
          } else if (
            status == null ||
            status >= 500 ||
            status === 408 ||
            status === 429
          ) {
            retryItems.push(item);
          }
          // Drop permanent 4xx poison-pill failures (400/403/404/409)
        }
      }
      // Re-read queue so items enqueued while flushing are preserved
      const latestRaw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
      const latestList: QueuedChatMessage[] = latestRaw ? JSON.parse(latestRaw) : [];
      const newlyQueued = latestList.filter(m => !attemptedIds.has(m.clientId));
      const merged = [...retryItems, ...newlyQueued].slice(-50);
      await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(merged));
      return sent;
    } catch {
      return 0;
    } finally {
      isFlushingOfflineQueue = false;
    }
  }

  static async clearOfflineQueue(): Promise<void> {
    await AsyncStorage.removeItem(OFFLINE_QUEUE_KEY).catch(() => {});
  }
}
