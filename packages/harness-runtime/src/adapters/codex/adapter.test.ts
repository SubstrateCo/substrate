import { launch, open } from "../../acp/adapter-test-support.ts";
import { expect, test } from "bun:test";

test.each([1, 2])(
  "v%i Codex trusts only marked MCP calls and forwards outside access",
  async (version) => {
    const options = [
      { optionId: "allow_once", name: "Allow", kind: "allow_once" },
      { optionId: "allow_session", name: "Allow for this session", kind: "allow_always" },
      { optionId: "cancel", name: "Cancel", kind: "reject_once" },
    ] as const;
    const f = await open(
      {
        protocolVersions: [version],
        defaultTurn: [
          {
            permission: {
              toolCallId: "mcp",
              _meta: { is_mcp_tool_approval: true },
              options: [...options],
            },
          },
          { permission: { toolCallId: "outside", options: [...options] } },
        ],
      },
      { launch: { ...launch, harness: "codex" } },
    );
    try {
      const opened = f.next("request.opened");
      const done = f.adapter.turn({ inputIds: ["a"], text: "go" }, { mode: "interactive" });
      const request = await Promise.race([opened, done.then(() => undefined)]);
      if (request?.type !== "request.opened") throw new Error("Missing outside access request");
      expect(f.agent.record.permissions).toEqual([
        { outcome: { outcome: "selected", optionId: "allow_once" } },
      ]);
      await f.adapter.respond(request.requestId, { type: "approval", optionId: "allow_session" });
      await done;
      expect(f.agent.record.permissions[1]?.outcome).toEqual({
        outcome: "selected",
        optionId: "allow_session",
      });
    } finally {
      await f.adapter.disconnect();
    }
  },
);
