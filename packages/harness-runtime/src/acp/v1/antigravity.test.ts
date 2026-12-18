import { open } from "../adapter-test-support.ts";
import type { AcpLaunch } from "../api.ts";
import { acpManifest } from "../detect/manifest.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const launch: AcpLaunch = {
  harness: "antigravity",
  command: "agy",
  args: ["acp"],
  version: "1.6.0",
};
const prefixChannel = acpManifest.antigravity.prefixChannel;
const prefix = "# Policy\n\nPreserve whitespace.\n";
const extension = { antigravity: { systemPrompt: { append: true } } };

test.each(["new", "resume", "load"] as const)(
  "Antigravity appends the same managed prefix on session/%s",
  async (method) => {
    const resumeId = method === "new" ? undefined : "saved-session";
    const f = await open(
      {
        agentCapabilities: {
          loadSession: true,
          mcpCapabilities: { http: true },
          sessionCapabilities: {
            additionalDirectories: {},
            close: {},
            ...(method !== "load" && { resume: {} }),
          },
          _meta: extension,
        },
      },
      { launch, prefixChannel, prefix, resumeId },
      { directory: "C:/workspace", managedDirectory: "C:/agent", sessionTitle: "Agent" },
    );
    try {
      expect(f.calls(`session/${method}`)).toEqual([
        {
          ...(resumeId && { sessionId: resumeId }),
          cwd: "C:/workspace",
          additionalDirectories: ["C:/agent"],
          mcpServers: [],
          _meta: { antigravity: { systemPrompt: { append: prefix } } },
        },
      ]);
      expect(f.calls("session/set_title")).toEqual([]);
      expect(f.adapter.capabilities.steer).toBe(false);
      if (method === "load") expect(f.events).toEqual([]);
    } finally {
      await f.adapter.disconnect();
    }
    expect(f.calls("session/close")).toEqual([{ sessionId: resumeId ?? "fake-session-1" }]);
  },
);

test("Antigravity cannot open a managed session without advertised prompt support", async () => {
  await rejects(
    open(
      {
        agentCapabilities: {
          _meta: { antigravity: { systemPrompt: { append: false } } },
        },
      },
      { launch, prefixChannel, prefix },
    ),
    { code: "unsupported-capability" },
  );
});
