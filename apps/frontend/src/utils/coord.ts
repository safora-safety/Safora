export function isValidCoord(lat: unknown, lng: unknown): boolean {
  if (
    lat === null ||
    lat === undefined ||
    lng === null ||
    lng === undefined ||
    typeof lat === 'boolean' ||
    typeof lng === 'boolean'
  ) {
    return false;
  }

  if (typeof lat === 'string' && lat.trim() === '') return false;
  if (typeof lng === 'string' && lng.trim() === '') return false;

  const numLat = Number(lat);
  const numLng = Number(lng);

  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    return false;
  }

  return Math.abs(numLat) <= 90 && Math.abs(numLng) <= 180;
}

export function formatSafeDate(
  val: unknown,
  options?: Intl.DateTimeFormatOptions,
  locale: string = 'en-IN'
): string {
  if (val === null || val === undefined || val === '') {
    return '—';
  }
  const date = val instanceof Date ? val : new Date(val as string | number);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return options ? date.toLocaleString(locale, options) : date.toLocaleString(locale);
}
