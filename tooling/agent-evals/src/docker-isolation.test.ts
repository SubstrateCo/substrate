import {
  createIsolatedTrialRunner,
  createInterruptedTrialCleanup,
  credentials,
  snapshotPathAllowed,
  trialArguments,
  type IsolatedTrialInput,
} from "../docker/run.ts";
import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function fixture(
  run: (context: {
    input: IsolatedTrialInput;
    execute: ReturnType<typeof createIsolatedTrialRunner>;
    cleanup: ReturnType<typeof createInterruptedTrialCleanup>;
    setOrphans: (ids: string) => void;
    commands: { args: string[]; env: NodeJS.ProcessEnv; timeout: number }[];
    sources: string[];
  }) => Promise<void>,
  options: { exit?: number; missing?: boolean; cleanup?: number; scenario?: string } = {},
) {
  const out = await mkdtemp(join(tmpdir(), "docker-isolation-test-"));
  const commands: { args: string[]; env: NodeJS.ProcessEnv; timeout: number }[] = [];
  const sources: string[] = [];
  let orphans = "";
  const input: IsolatedTrialInput = {
    kind: "tools",
    scenario: "task-from-chat",
    model: "sonnet",
    seed: 42,
    amnesia: false,
    out,
  };
  const dependencies: Parameters<typeof createIsolatedTrialRunner>[0] = {
    env: {
      PATH: "test-path",
      ProgramFiles: "C:\\Program Files",
      SECRET_HOST_TOKEN: "never",
      COMPOSE_FILE: "host.yaml",
      EVALS_PROJECT: "shared",
    },
    snapshot: async (source) => {
      sources.push(source);
    },
    credentials: async (family, secrets) => {
      await writeFile(join(secrets, "selected"), family);
    },
    command: async (args, env, log, timeout) => {
      commands.push({ args, env, timeout });
      if (args.includes("ps")) {
        await writeFile(`${log}.stdout.log`, orphans);
      }
      if (args[1] === "rm") orphans = "";
      if (args.includes("run")) {
        if (!options.missing) {
          await mkdir(join(out, "trial", "runs"), { recursive: true });
          await writeFile(
            join(out, "trial", "runs", "grade.json"),
            JSON.stringify({
              scenario: options.scenario ?? input.scenario,
              harness: env.EVALS_HARNESS,
              modelId: env.EVALS_MODEL_ID,
              model: input.amnesia ? `${input.model}-amnesia` : input.model,
              success: options.exit !== 1,
              checks: [{ name: "task saved", pass: options.exit !== 1 }],
              record: { turns: [] },
            }),
          );
        }
        return options.exit ?? 0;
      }
      return args.includes("down") ? (options.cleanup ?? 0) : 0;
    },
  };
  const execute = createIsolatedTrialRunner(dependencies);
  const cleanup = createInterruptedTrialCleanup(dependencies);
  try {
    await run({
      input,
      execute,
      cleanup,
      setOrphans: (ids) => {
        orphans = ids;
      },
      commands,
      sources,
    });
  } finally {
    await rm(out, { recursive: true, force: true });
  }
}

describe("isolated Docker trials", () => {
  test("Codex workers cannot rotate the host refresh token or access unrelated keys", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codex-auth-test-"));
    try {
      const source = join(dir, "source.json");
      const payload = Buffer.from(
        JSON.stringify({ exp: Math.ceil(Date.now() / 1000) + 86400 }),
      ).toString("base64url");
      const tokens = { access_token: `a.${payload}.b`, id_token: "id", account_id: "account" };
      await writeFile(
        source,
        JSON.stringify({
          auth_mode: "chatgpt",
          tokens: { ...tokens, refresh_token: "private" },
          OPENAI_API_KEY: "other",
        }),
      );
      await credentials("codex", dir, { EVALS_CODEX_AUTH: source });
      expect(JSON.parse(await readFile(join(dir, "codex-auth.json"), "utf8"))).toEqual({
        auth_mode: "chatgpt",
        tokens: { ...tokens, refresh_token: "" },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("Codex Terra runs with its native model ID and dedicated image", async () => {
    await fixture(async ({ input, execute, commands }) => {
      input.model = "codex-terra";
      await execute(input);
      const run = commands.find((entry) => entry.args.includes("run"))!;
      expect(run.env).toMatchObject({
        EVALS_IMAGE: "substrate-agent-evals:codex-0.180.0",
        EVALS_HARNESS: "codex",
        EVALS_MODEL_ID: "gpt-6.1-terra",
      });
    });
  });
  test("invokes one seeded trial without inheriting host settings and removes its volumes", async () => {
    await fixture(async ({ input, execute, commands, sources }) => {
      const result = await execute(input);
      expect(result).toMatchObject({ scenario: input.scenario, model: "sonnet", success: true });
      const run = commands.find((entry) => entry.args.includes("run"))!;
      expect(run.args.slice(run.args.indexOf("evals") + 1)).toEqual(trialArguments(input));
      expect(run.env.EVALS_SEED).toBe("42");
      expect(run.env.EVALS_HARNESS).toBe("claude");
      expect(run.env.EVALS_MODEL_ID).toBe("sonnet");
      expect(run.args).not.toContain("--pull");
      expect(commands.find((entry) => entry.args.includes("up"))?.args).not.toContain(
        "--wait-timeout",
      );
      expect(run.env.SECRET_HOST_TOKEN).toBeUndefined();
      expect(run.env.ProgramFiles).toBe("C:\\Program Files");
      expect(run.env.COMPOSE_FILE).toBeUndefined();
      expect(run.env.EVALS_PROJECT).toBeUndefined();
      expect(run.env.EVALS_SRC).not.toContain(input.out);
      expect(run.timeout).toBe(75 * 60_000);
      const cleanup = commands.find((entry) => entry.args.includes("down"))!;
      expect(cleanup.args).toContain("--volumes");
      expect(cleanup.args[cleanup.args.indexOf("-p") + 1]).toBe(
        run.args[run.args.indexOf("-p") + 1],
      );
      expect(await readdir(input.out)).not.toContain("attempt.lock");
      expect(await readdir(sources[0]!).catch((error: Error) => error)).toBeInstanceOf(Error);
      expect(await execute(input).catch((error: Error) => error)).toMatchObject({
        message: "Attempt directory must be empty and must not be a symlink.",
      });
    });
  });

  test("accepts an exit-one failed grade", async () => {
    await fixture(
      async ({ input, execute }) => {
        expect(await execute(input)).toMatchObject({ success: false });
      },
      { exit: 1 },
    );
  });

  test("rejects an infrastructure exit even when a grade exists and still cleans up", async () => {
    await fixture(
      async ({ input, execute, commands }) => {
        expect(await execute(input).catch((error: Error) => error)).toMatchObject({
          message: "Trial container failed (exit 137).",
        });
        expect(commands.at(-1)?.args).toContain("down");
      },
      { exit: 137 },
    );
  });

  test("rejects missing results and mismatched results", async () => {
    await fixture(
      async ({ input, execute, commands }) => {
        expect(await execute(input).catch((error: Error) => error)).toBeInstanceOf(Error);
        expect(commands.at(-1)?.args).toContain("down");
      },
      { missing: true },
    );
    await fixture(
      async ({ input, execute }) => {
        expect(await execute(input).catch((error: Error) => error)).toMatchObject({
          message: "Graded result does not match the trial.",
        });
      },
      { scenario: "another-scenario" },
    );
  });

  test("reports cleanup failures rather than returning a grade", async () => {
    await fixture(
      async ({ input, execute }) => {
        const result = await execute(input).catch((error: Error) => error);
        expect(result).toBeInstanceOf(Error);
        if (!(result instanceof Error)) throw new Error("Expected cleanup failure.");
        expect(result.message).toContain("cleanup failed");
      },
      { cleanup: 1 },
    );
  });

  test("evolution amnesia selects one career and its matching grade", async () => {
    await fixture(async ({ input, execute, commands }) => {
      input.kind = "evolution";
      input.amnesia = true;
      expect(await execute(input)).toMatchObject({ model: "sonnet-amnesia" });
      const args = commands.find((entry) => entry.args.includes("run"))!.args;
      expect(args).toContain("tooling/agent-evals/src/evolution/cli.ts");
      expect(args).toContain("--careers");
      expect(args).toContain("--amnesia");
    });
  });

  test("restart cleanup ignores forged lock paths and removes only its deterministic project", async () => {
    await fixture(async ({ input, execute, cleanup, setOrphans, commands }) => {
      await execute(input);
      const original = commands.find((entry) => entry.args.includes("run"))!;
      const temporary = original.env.HOME!;
      const victim = await mkdtemp(join(tmpdir(), "docker-isolation-victim-"));
      try {
        await writeFile(join(victim, "keep"), "unrelated");
        await mkdir(join(temporary, "secrets"), { recursive: true });
        await writeFile(join(temporary, "secrets", "selected"), "synthetic");
        await writeFile(
          join(input.out, "attempt.lock"),
          JSON.stringify({
            project: "unrelated-project",
            temporary: victim,
          }),
        );
        commands.length = 0;
        setOrphans("abc123abc123\n");
        // A fresh cleanup closure models controller restart without any retained attempt state.
        await cleanup(input.out);
        const listing = commands.find((entry) => entry.args.includes("ps"))!;
        const project = original.args[original.args.indexOf("-p") + 1];
        expect(listing.args).toContain(`label=com.docker.compose.project=${project}`);
        expect(commands.find((entry) => entry.args.includes("rm"))?.args).toEqual([
          "docker",
          "rm",
          "--force",
          "abc123abc123",
        ]);
        expect(commands.find((entry) => entry.args.includes("down"))?.args).toContain("--volumes");
        expect(await readdir(temporary).catch((error: Error) => error)).toBeInstanceOf(Error);
        expect(await readFile(join(victim, "keep"), "utf8")).toBe("unrelated");
        await rm(join(input.out, "attempt.lock"));
        await cleanup(input.out);
        expect(await readFile(join(victim, "keep"), "utf8")).toBe("unrelated");
        expect(commands.filter((entry) => entry.args[1] === "rm")).toHaveLength(1);
      } finally {
        await rm(victim, { recursive: true, force: true });
      }
    });
  });

  test("excludes host state, reports, secrets and traversal from the source snapshot", () => {
    for (const path of [
      ".env",
      "apps/server/.env.production",
      ".git/config",
      ".runtime/evals/old/runs/run.json",
      "packages/a/node_modules/x/index.ts",
      "reports/run.json",
      "tooling/reports/run.json",
      "packages/a/credentials.json",
      "packages/a/auth.json",
      "packages/a/key.pem",
      "packages/a/../../host.json",
      "packages/a/.hidden/token.json",
    ])
      expect(snapshotPathAllowed(path)).toBe(false);
    for (const path of [
      "package.json",
      "bun.lock",
      "packages/contracts/src/index.ts",
      "packages/database/src/features/agent/runs/index.ts",
      "packages/contracts/src/credentials/types.ts",
      "packages/contracts/src/build/index.ts",
      "packages/contracts/src/reports/index.ts",
      "packages/database/bunfig.toml",
      "tooling/agent-evals/src/cli.ts",
      "patches/example.patch",
    ])
      expect(snapshotPathAllowed(path)).toBe(true);
  });
});
