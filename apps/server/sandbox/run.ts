import { authorizeStripeSandbox } from "../scripts/stripe-sandbox-guard";

if (import.meta.main) {
  const key = await authorizeStripeSandbox(process.env, async () => {
    const cli = Bun.spawn(["stripe", "whoami", "--format", "json"], {
      env: { ...process.env, STRIPE_API_KEY: process.env.STRIPE_SECRET_KEY },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [output] = await Promise.all([
      new Response(cli.stdout).text(),
      new Response(cli.stderr).text(),
    ]);
    if (await cli.exited)
      throw new Error(
        "Stripe CLI sandbox authentication failed. Run stripe login for the sandbox.",
      );
    return output;
  });
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "--timeout",
      "30000",
      "--preload",
      "../../packages/database/src/testing/database/preload.ts",
      "./sandbox/stripe-billing.sandbox.ts",
    ],
    {
      env: { ...process.env, STRIPE_SECRET_KEY: key },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  process.exitCode = await child.exited;
}
