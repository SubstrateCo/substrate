import { deviceHeaders } from "../test-support/agent-work";
import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { runningTurn } from "./managed-support";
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
  const {
    context: { installationId, agentId, turnId, attempt },
  } = await runningTurn(owner, workspace.id, "Go");
  const turn = { turnId, attempt };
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
