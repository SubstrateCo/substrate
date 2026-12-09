import { z } from "zod";

type Environment = Record<string, string | undefined>;
export const stripeSandboxAccountId = "acct_1UjrIXPMNXVIy2gM";

/** Local checks run before CLI authentication, database setup, or any Stripe request. */
export function requireStripeSandboxEnvironment(env: Environment) {
  if (env.STRIPE_SANDBOX_E2E !== "1")
    throw new Error("Real Stripe tests require explicit STRIPE_SANDBOX_E2E=1.");
  const key = env.STRIPE_SECRET_KEY ?? "";
  if (!/^(sk|rk)_test_\w+$/.test(key))
    throw new Error("The Stripe sandbox requires a test-mode key (sk_test_ or rk_test_).");
  const database = URL.parse(env.TEST_DATABASE_URL ?? "");
  const localDatabase =
    database?.port === "5433" && ["localhost", "127.0.0.1"].includes(database.hostname);
  if (!localDatabase || database.pathname !== "/substrate_stripe_sandbox_test")
    throw new Error("The Stripe sandbox requires substrate_stripe_sandbox_test on local PG5433.");
  return key;
}

const sandboxIdentity = z.object({
  authenticated: z.literal(true),
  account_id: z.literal(stripeSandboxAccountId),
  test_mode_key: z.object({ available: z.literal(true) }),
});

/** whoami output stays private; only the fixed account and test-key availability are checked. */
export async function authorizeStripeSandbox(env: Environment, whoami: () => Promise<string>) {
  const key = requireStripeSandboxEnvironment(env);
  const output = await whoami();
  try {
    sandboxIdentity.parse(JSON.parse(output));
  } catch {
    throw new Error("Stripe CLI must authenticate to the authorized sandbox with a test-mode key.");
  }
  return key;
}
