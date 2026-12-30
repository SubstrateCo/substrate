import { runLifecycle } from "../native.ts";
import { createUpdateChecks } from "./updates.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

const responses = new Map([
  ["https://downloads.claude.ai/claude-code-releases/latest", "2.1.336\n"],
  [
    "https://releases.openai.com/codex/channels/latest",
    JSON.stringify({ tag_name: "rust-v0.173.0", assets: [] }),
  ],
  [
    "https://opencode.ai/update/api/latest/cli/npm",
    JSON.stringify({ channel: "latest", version: "2.4.4" }),
  ],
]);

function fixture(
  answer: (url: string) => Response | Promise<Response> = (url) => new Response(responses.get(url)),
) {
  const requested: string[] = [];
  const checks = Effect.runSync(
    createUpdateChecks({
      fetch: async (url) => {
        requested.push(url);
        return answer(url);
      },
    }),
  );
  return { checks, requested };
}

test("each CLI's latest version is read from the release source the CLI itself checks", async () => {
  const { checks } = fixture();
  expect(await runLifecycle(checks.latest("claude"))).toBe("2.1.336");
  expect(await runLifecycle(checks.latest("codex"))).toBe("0.173.0");
  expect(await runLifecycle(checks.latest("opencode"))).toBe("2.4.4");
});

test("Antigravity reads its version from the CLI installer's platform manifest", async () => {
  const f = fixture(() => Response.json({ version: "1.6.0" }));
  expect(await runLifecycle(f.checks.latest("antigravity"))).toBe("1.6.0");
  const os = process.platform === "win32" ? "windows" : process.platform;
  const arch = process.arch === "x64" ? "amd64" : process.arch;
  expect(f.requested).toEqual([
    `https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${os}_${arch}.json`,
  ]);
});

test("concurrent consumers share a check and reuse its version for six hours after completion", async () => {
  const response = Promise.withResolvers<void>();
  const f = fixture(async (url) => {
    await response.promise;
    return new Response(responses.get(url));
  });
  await runLifecycle(
    Effect.gen(function* () {
      const latest = f.checks.latest("claude");
      const first = yield* Effect.forkChild(latest, { startImmediately: true });
      yield* TestClock.adjust(60_000);
      const second = yield* Effect.forkChild(latest, { startImmediately: true });
      expect(f.requested).toHaveLength(1);
      response.resolve();
      expect(yield* Fiber.join(first)).toBe("2.1.336");
      expect(yield* Fiber.join(second)).toBe("2.1.336");
      yield* TestClock.adjust(6 * 60 * 60_000 - 1);
      expect(yield* latest).toBe("2.1.336");
      expect(f.requested).toHaveLength(1);
      yield* TestClock.adjust(1);
      yield* latest;
      expect(f.requested).toHaveLength(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

test("a failed check reads as unknown and is retried after thirty minutes", async () => {
  const f = fixture(() => new Response("<html>blocked</html>", { status: 403 }));
  await runLifecycle(
    Effect.gen(function* () {
      const latest = f.checks.latest("codex");
      expect(yield* latest).toBeUndefined();
      yield* TestClock.adjust(30 * 60_000 - 1);
      yield* latest;
      expect(f.requested).toHaveLength(1);
      yield* TestClock.adjust(1);
      yield* latest;
      expect(f.requested).toHaveLength(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});
