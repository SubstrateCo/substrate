import { authorizeStripeSandbox } from "./stripe-sandbox-guard";
import { expect, test } from "bun:test";

const environment = {
  STRIPE_SANDBOX_E2E: "1",
  STRIPE_SECRET_KEY: "rk_test_guard_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_guard_fixture",
  STRIPE_SEAT_PRICE_ID: "price_guard_fixture",
  TEST_DATABASE_URL: "postgres://localhost:5433/substrate_stripe_sandbox_test",
};
const identity = {
  authenticated: true,
  account_id: "acct_1UjrIXPMNXVIy2gM",
  test_mode_key: { available: true },
};

test.each([undefined, "", "0", "true"])(
  "without explicit opt-in (%s), even a key cannot start external preflight",
  async (flag) => {
    let calls = 0;
    const error = await authorizeStripeSandbox(
      { ...environment, STRIPE_SANDBOX_E2E: flag },
      async () => {
        calls++;
        return JSON.stringify(identity);
      },
    ).then(
      () => null,
      (error: Error) => error,
    );
    expect(error?.message).toContain("STRIPE_SANDBOX_E2E=1");
    expect(calls).toBe(0);
  },
);

test.each(["sk_live_guard_fixture", "rk_live_guard_fixture", "", undefined])(
  "refuses non-test credentials (%s) before any CLI call",
  async (key) => {
    let calls = 0;
    const error = await authorizeStripeSandbox(
      { ...environment, STRIPE_SECRET_KEY: key },
      async () => {
        calls++;
        return JSON.stringify(identity);
      },
    ).then(
      () => null,
      (error: Error) => error,
    );
    expect(error?.message).toContain("test-mode key");
    expect(calls).toBe(0);
  },
);

test.each([
  "postgres://localhost:5433/another_test",
  "postgres://localhost:5432/substrate_stripe_sandbox_test",
  "postgres://remote:5433/substrate_stripe_sandbox_test",
  "",
])("refuses an unsafe database before external preflight (%s)", async (url) => {
  let calls = 0;
  const error = await authorizeStripeSandbox(
    { ...environment, TEST_DATABASE_URL: url },
    async () => {
      calls++;
      return JSON.stringify(identity);
    },
  ).then(
    () => null,
    (error: Error) => error,
  );
  expect(error?.message).toContain("local PG5433");
  expect(calls).toBe(0);
});

test.each([
  { ...identity, authenticated: false },
  { ...identity, account_id: "acct_other" },
  { ...identity, test_mode_key: { available: false } },
  {},
  "invalid identity",
])("refuses CLI identity that cannot prove the authorized sandbox (%j)", async (whoami) => {
  const error = await authorizeStripeSandbox(environment, async () => JSON.stringify(whoami)).then(
    () => null,
    (error: Error) => error,
  );
  expect(error?.message).toContain("authorized sandbox");
});

test.each(["sk_test_guard_fixture", "rk_test_guard_fixture"])(
  "accepts explicit opt-in, isolated database, and verified sandbox (%s)",
  async (key) => {
    expect(
      await authorizeStripeSandbox({ ...environment, STRIPE_SECRET_KEY: key }, async () =>
        JSON.stringify(identity),
      ),
    ).toBe(key);
  },
);

test("the separate runner refuses accidental environment keys without starting the suite", async () => {
  const child = Bun.spawn([process.execPath, "./sandbox/run.ts"], {
    env: { ...process.env, ...environment, STRIPE_SANDBOX_E2E: "0" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, error] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect(await child.exited).toBe(1);
  expect(error).toContain("Real Stripe tests require explicit STRIPE_SANDBOX_E2E=1.");
  expect(output).toBe("");
  expect(error).not.toContain(environment.STRIPE_SECRET_KEY);
});

test("the explicit sandbox filename loads without running setup during test collection", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "./sandbox/stripe-billing.sandbox.ts",
      "--test-name-pattern",
      "^collection-only$",
      "--pass-with-no-tests",
    ],
    {
      env: { ...process.env, ...environment },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const output = (
    await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  ).join("\n");
  expect(await child.exited, output).toBe(0);
  expect(output).toContain("skipping 7 tests");
  expect(output).not.toContain("Stripe CLI");
});

test("normal discovery excludes the real suite even with inherited opt-in and live credentials", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "src",
      "scripts",
      "--test-name-pattern",
      "^collection-only$",
      "--pass-with-no-tests",
    ],
    {
      env: {
        ...process.env,
        STRIPE_SANDBOX_E2E: "1",
        STRIPE_SECRET_KEY: "sk_live_discovery_fixture",
        STRIPE_WEBHOOK_SECRET: "whsec_discovery_fixture",
        STRIPE_SEAT_PRICE_ID: "price_discovery_fixture",
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const output = (
    await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  ).join("\n");
  expect(await child.exited, output).toBe(0);
  expect(output).not.toContain("stripe-billing.sandbox.ts");
  expect(output).not.toContain("requires a test-mode key");
});
