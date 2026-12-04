import { ServiceError } from "../../../shared/service-result";

const windowMs = 10 * 60_000;
const issuanceLimit = 10;

export function createMeetingIceLimit(now: () => number = Date.now) {
  const issuances = new Map<string, number[]>();
  return (userId: string, consume = true) => {
    const timestamp = now();
    const cutoff = timestamp - windowMs;
    for (const [id, timestamps] of issuances) {
      const active = timestamps.filter((timestamp) => timestamp > cutoff);
      if (active.length) issuances.set(id, active);
      else issuances.delete(id);
    }
    const timestamps = issuances.get(userId) ?? [];
    if (timestamps.length >= issuanceLimit)
      throw new ServiceError(
        "RATE_LIMITED",
        "Too many meeting connection attempts. Try again in a few minutes.",
      );
    if (consume) {
      timestamps.push(timestamp);
      issuances.set(userId, timestamps);
    }
  };
}
