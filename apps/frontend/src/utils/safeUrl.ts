export function toSafeHttpUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const base =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    const parsed = new URL(trimmed, base);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Invalid URL
  }
  return undefined;
}

export function toSafeTelHref(phone?: string | null): string | undefined {
  if (!phone || typeof phone !== 'string') return undefined;
  const cleaned = phone.trim().replace(/[^\d+\-().\s]/g, '');
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 3) return undefined;
  const dialable = cleaned.startsWith('+') ? `+${digits}` : digits;
  return `tel:${dialable}`;
}
