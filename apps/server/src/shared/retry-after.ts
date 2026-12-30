import { DateTime, Duration, Result } from "effect";
import { Headers } from "effect/http";

/** Parses an HTTP `Retry-After` header (non-negative seconds or HTTP date) into milliseconds from `now`. */
export function parseRetryAfterMs(
  header: string | null,
  now = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): number | null {
  if (header === null) return null;
  const parsed = Headers.parseRetryAfter(header);
  if (Result.isFailure(parsed)) return null;
  const delay = Duration.toMillis(Headers.retryAfterDelay(parsed.success, now));
  return Number.isFinite(delay) ? delay : null;
}
