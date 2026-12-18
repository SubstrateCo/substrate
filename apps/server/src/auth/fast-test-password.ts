import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const prefix = "e2e-sha256:";

export function isE2eDatabase(databaseURL: string) {
  try {
    return new URL(databaseURL).pathname.endsWith("_e2e_test");
  } catch {
    return false;
  }
}

export function isFastE2eAuthEnabled(databaseURL: string) {
  return (
    process.env.NODE_ENV === "test" &&
    process.env.SUBSTRATE_E2E_FAST_AUTH === "1" &&
    isE2eDatabase(databaseURL)
  );
}

export function isFastE2eSeedEnabled(databaseURL: string) {
  return (
    process.env.NODE_ENV === "test" &&
    process.env.SUBSTRATE_E2E_FAST_SEED === "1" &&
    isE2eDatabase(databaseURL)
  );
}

export async function fastHashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const digest = createHash("sha256").update(`${salt}:${password}`).digest("hex");
  return `${prefix}${salt}:${digest}`;
}

export async function fastVerifyPassword({ hash, password }: { hash: string; password: string }) {
  if (!hash.startsWith(prefix)) return false;
  const [salt, expected] = hash.slice(prefix.length).split(":");
  if (!salt || !expected) return false;
  const actual = createHash("sha256").update(`${salt}:${password}`).digest("hex");
  const a = Buffer.from(actual, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
