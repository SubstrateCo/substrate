import { claimOne, host, registerDevice, deviceHeaders } from "../test-support/agent-work";
import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const origin = appOrigin;

test("MCP calls require a verified owner, active workspace, trusted origin and strict tool input", async ({
  actors,
  workspace: createWorkspace,
  request: anonymous,
}) => {
  const [scoped] = await createWorkspace(actors.owner);
  const owner = scoped.request;
  const other = actors.outsider.request;
  const workspace = { id: scoped.organizationId };
  const otherWorkspace = { id: actors.outsider.organizationId };
  const installationId = crypto.randomUUID();
  await registerDevice(owner, installationId);
  const saved = await owner.post("/api/v1/agents/actors/save", {
    headers: { origin, "x-substrate-installation": installationId },
    data: { name: "Research", instructions: "Help", harness: "opencode", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const agentId: string = (await saved.json()).data.id;
  const dm = await owner.post("/api/v1/messaging/conversations", {
    headers: { origin },
    data: { organizationId: workspace.id, kind: "agent_dm", agentIds: [agentId] },
  });
  expect(dm.ok()).toBe(true);
  const sent = await owner.post("/api/v1/messaging/messages", {
    headers: { origin },
    data: { organizationId: workspace.id, conversationId: (await dm.json()).data.id, body: "Go" },
  });
  expect(sent.ok()).toBe(true);
  const home = host(owner, workspace.id, installationId);
  const claimed = await claimOne(home);
  expect((await home(`host/turns/${claimed.turn.id}/start`, { attempt: 1 })).ok()).toBe(true);
  const turn = { turnId: claimed.turn.id, attempt: claimed.turn.attempt };
  const data = { organizationId: workspace.id, agentId, tool: "list_projects", input: {}, turn };
  const headers = { origin, ...deviceHeaders(owner, installationId) };
  const { turn: _turn, ...withoutTurn } = data;
  // list_projects only reads, so every call runs together.
  await concurrently(
    async () =>
      expect((await owner.post("/api/v1/mcp/call", { headers, data: withoutTurn })).status()).toBe(
        400,
      ),
    async () => {
      const valid = await owner.post("/api/v1/mcp/call", { headers, data });
      expect(valid.ok()).toBe(true);
      expect(await valid.json()).toEqual({ success: true, data: { items: [], nextCursor: null } });
    },
    async () =>
      expect(
        (await anonymous.post("/api/v1/mcp/call", { headers: { origin }, data })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await owner.post("/api/v1/mcp/call", {
            headers: { origin: "https://evil.example" },
            data,
          })
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (
          await other.post("/api/v1/mcp/call", {
            headers: { origin },
            data: { ...data, organizationId: otherWorkspace.id },
          })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await owner.post("/api/v1/mcp/call", {
            headers,
            data: { ...data, organizationId: otherWorkspace.id },
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await owner.post("/api/v1/mcp/call", {
            headers,
            data: { ...data, input: { actorEntityId: crypto.randomUUID() } },
          })
        ).status(),
      ).toBe(400),
    async () =>
      expect(
        (
          await owner.post("/api/v1/mcp/call", {
            headers,
            data: { ...data, tool: "request_http" },
          })
        ).status(),
      ).toBe(400),
  );
});
