import { createUpdateChecks } from "./updates.ts";
import { expect, test } from "bun:test";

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

function fixture(answer: (url: string) => Response = (url) => new Response(responses.get(url))) {
  let time = 0;
  const requested: string[] = [];
  const checks = createUpdateChecks({
    now: () => time,
    fetch: async (url) => {
      requested.push(url);
      return answer(url);
    },
  });
  return {
    checks,
    requested,
    advance(ms: number) {
      time += ms;
    },
  };
}

test("each CLI's latest version is read from the release source the CLI itself checks", async () => {
  const { checks } = fixture();
  expect(await checks.latest("claude")).toBe("2.1.336");
  expect(await checks.latest("codex")).toBe("0.173.0");
  expect(await checks.latest("opencode")).toBe("2.4.4");
});

test("a known version is reused for six hours", async () => {
  const f = fixture();
  await f.checks.latest("claude");
  f.advance(6 * 60 * 60_000 - 1);
  await f.checks.latest("claude");
  expect(f.requested).toHaveLength(1);
  f.advance(1);
  await f.checks.latest("claude");
  expect(f.requested).toHaveLength(2);
});

test("a failed check reads as unknown and is retried after thirty minutes", async () => {
  const f = fixture(() => new Response("<html>blocked</html>", { status: 403 }));
  expect(await f.checks.latest("codex")).toBeUndefined();
  f.advance(30 * 60_000 - 1);
  await f.checks.latest("codex");
  expect(f.requested).toHaveLength(1);
  f.advance(1);
  await f.checks.latest("codex");
  expect(f.requested).toHaveLength(2);
});
