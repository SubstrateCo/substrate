import { ServiceError } from "../../../shared/service-result";

const windowMs = 10 * 60_000;
const issuanceLimit = 10;

export function createMeetingIceLimit(now: () => number = Date.now) {
  const issuances = new Map<string, number[]>();
  return (userId: string, consume = true) => {
    const timestamp = now();
    const cutoff = timestamp - windowMs;
    // Users are ordered by last issuance, oldest first.
    for (const [id, history] of issuances) {
      if (history.some((time) => time > cutoff)) break;
      issuances.delete(id);
    }
    const timestamps = issuances.get(userId)?.filter((time) => time > cutoff) ?? [];
    if (timestamps.length >= issuanceLimit)
      throw new ServiceError(
        "RATE_LIMITED",
        "Too many meeting connection attempts. Try again in a few minutes.",
      );
    if (consume) {
      timestamps.push(timestamp);
      issuances.delete(userId);
      issuances.set(userId, timestamps);
    }
  };
}
