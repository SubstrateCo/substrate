import { withTemporarySecrets } from "./secrets.ts";
/**
 * Runs an eval inside a Linux container, so that the agents' harness sessions, their files and
 * their database never touch this machine. Usage:
 *
 *   bun run evals:docker evolution --label my-change --models sonnet,opus,sol,terra
 *   bun run evals:docker tools --label probe --scenarios task-from-chat --models sonnet
 *
 * The container gets a read-only copy of this checkout and of this machine's harness sign-ins:
 * the Claude Code credentials file, and the active OpenAI account of OpenCode. Reports arrive in
 * .runtime/evals/<label>. Runs share the eval database: for a second run at the same time, set
 * EVALS_PROJECT to another name.
 */
import { Database } from "bun:sqlite";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

const scripts = {
  evolution: "tooling/agent-evals/src/evolution/cli.ts",
  tools: "tooling/agent-evals/src/cli.ts",
  trace: "tooling/agent-evals/src/trace.ts",
  models: "tooling/agent-evals/src/models.ts",
};
const [kind = "", ...args] = process.argv.slice(2);
const script = Object.entries(scripts).find(([name]) => name === kind)?.[1];
if (!script) throw new Error(`Usage: run.ts <${Object.keys(scripts).join("|")}> [options]`);

/**
 * A harness in the container must not renew a token: a renewal there can sign this machine out.
 * So a sign-in that expires soon is refused here, where its owner can renew it.
 */
function fresh(name: string, expiresAt: number, renew: string) {
  const minutes = Math.round((expiresAt - Date.now()) / 60_000);
  if (kind !== "trace" && Number.isFinite(minutes) && minutes < 90)
    throw new Error(`The ${name} sign-in expires in ${minutes} minutes. ${renew}`);
}

const code = await withTemporarySecrets(async (secrets) => {
  const claude = process.env.CLAUDE_CREDENTIALS ?? join(homedir(), ".claude", ".credentials.json");
  if (existsSync(claude)) {
    const credentials = readFileSync(claude, "utf8");
    const parsed = z
      .object({ claudeAiOauth: z.object({ expiresAt: z.number() }) })
      .safeParse(JSON.parse(credentials));
    if (parsed.success)
      fresh(
        "Claude Code",
        parsed.data.claudeAiOauth.expiresAt,
        "Run claude once here to renew it.",
      );
    writeFileSync(join(secrets, "claude-credentials.json"), credentials);
  }

  // OpenCode keeps sign-ins in its database. Read the active OpenAI account without changing the
  // database, and hand it to the container as a legacy auth.json, which a new OpenCode imports.
  const opencode =
    process.env.OPENCODE_DB ?? join(homedir(), ".local", "share", "opencode", "opencode.db");
  if (existsSync(opencode)) {
    using database = new Database(opencode, { readonly: true });
    const row = z
      .object({ value: z.string() })
      .safeParse(
        database
          .query("SELECT value FROM credential WHERE integration_id = 'openai' AND active = 1")
          .get(),
      );
    const account = row.success
      ? z
          .object({
            type: z.literal("oauth"),
            access: z.string(),
            refresh: z.string(),
            expires: z.number(),
            metadata: z.object({ accountID: z.string() }).partial().optional(),
          })
          .safeParse(JSON.parse(row.data.value))
      : undefined;
    if (account?.success) {
      fresh("OpenCode OpenAI", account.data.expires, "Use OpenCode once here to renew it.");
      const { access, refresh, expires, metadata } = account.data;
      writeFileSync(
        join(secrets, "opencode-auth.json"),
        JSON.stringify({
          openai: { type: "oauth", access, refresh, expires, accountId: metadata?.accountID },
        }),
      );
    }
  }

  const directory = import.meta.dirname;
  const env = {
    ...process.env,
    EVALS_SECRETS: secrets,
    EVALS_OUT: process.env.EVALS_OUT ?? resolve(directory, "../../../.runtime/evals"),
  };
  // Runs of one project share a database and a work folder. EVALS_PROJECT names another project,
  // with its own, so that a second run can go at the same time.
  const compose = [
    "docker",
    "compose",
    "-p",
    process.env.EVALS_PROJECT ?? "substrate-evals",
    "-f",
    join(directory, "compose.yaml"),
  ];
  const run = (command: string[]) =>
    Bun.spawn(command, { env, stdout: "inherit", stderr: "inherit" }).exited;
  let code = await run([...compose, "build", "--quiet", "evals"]);
  if (code === 0) code = await run([...compose, "run", "--rm", "evals", script, ...args]);
  return code;
});
process.exit(code);
