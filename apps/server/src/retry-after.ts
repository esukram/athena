/** `Retry-After` in milliseconds: it holds either seconds or a date. */
export function parseRetryAfter(
  value: string | null | undefined,
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  const ms = Number.isNaN(seconds)
    ? Date.parse(value) - Date.now()
    : seconds * 1000;
  return ms > 0 ? ms : undefined;
}
