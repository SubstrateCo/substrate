import { test } from "../test-support/fixtures";
import {
  agent,
  connections,
  createConnection,
  headers,
  managementPath,
  mutation,
} from "./managed-support";
import { expect } from "@playwright/test";

test("an external assistant cannot be assigned a managed turn connection", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const connection = await createConnection(owner.request, { tier: "workspace" });
  const response = await owner.request.post("/api/v1/agents/actors/external", {
    headers,
    data: { provider: "muse", name: "Muse" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { data }: { data: { id: string } } = await response.json();
  const assigned = await mutation(owner.request, connection.id, "assign", {
    agentId: data.id,
    enabled: true,
  });
  expect(assigned.status()).toBe(404);
});

test("only the owner can attach a workspace connection to a paused Marketplace agent", async ({
  actors,
  workspace,
}) => {
  const [admin, member] = await workspace(actors.owner, actors.member);
  const shared = await createConnection(admin.request, { tier: "workspace" });
  const agentId = await agent(member.request, crypto.randomUUID(), false);
  const assignment = { agentId, enabled: true };
  expect((await mutation(admin.request, shared.id, "assign", assignment)).status()).toBe(404);
  const attached = await mutation(member.request, shared.id, "assign", assignment);
  expect(attached.ok(), await attached.text()).toBe(true);
  expect(
    (await connections(member.request)).connections.find((row) => row.id === shared.id)?.agentIds,
  ).toContain(agentId);
});

test("managed catalogs isolate personal owners and organizations without revealing service credentials", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const secret = `shared-secret-${crypto.randomUUID()}`;
  const shared = await createConnection(owner.request, { tier: "workspace", secret });
  const personal = await createConnection(owner.request);
  const memberPersonal = await createConnection(member.request);
  const ownerList = await connections(owner.request);
  const memberList = await connections(member.request);
  const outsiderList = await connections(actors.outsider.request);

  expect(ownerList.canPublish).toBe(true);
  expect(memberList.canPublish).toBe(false);
  expect(ownerList.connections.map((row) => row.id).sort()).toEqual(
    [shared.id, personal.id].sort(),
  );
  expect(memberList.connections.map((row) => row.id).sort()).toEqual(
    [shared.id, memberPersonal.id].sort(),
  );
  expect(memberList.connections.find((row) => row.id === shared.id)).toMatchObject({
    canManage: false,
  });
  for (const id of [shared.id, personal.id, memberPersonal.id]) {
    expect(outsiderList.connections.map((row) => row.id)).not.toContain(id);
  }
  expect(JSON.stringify([ownerList, memberList, outsiderList])).not.toContain(secret);
  for (const row of [...ownerList.connections, ...memberList.connections]) {
    expect(row).not.toHaveProperty("secret");
    expect(row).not.toHaveProperty("encryptedSecret");
    expect(row).not.toHaveProperty("encryptedGrant");
  }

  const memberAgent = await agent(member.request, crypto.randomUUID());
  const assigned = await mutation(member.request, shared.id, "assign", {
    agentId: memberAgent,
    enabled: true,
  });
  expect(assigned.ok(), await assigned.text()).toBe(true);
  expect(
    (await connections(member.request)).connections.find((row) => row.id === shared.id)?.agentIds,
  ).toContain(memberAgent);

  for (const [request, connectionId] of [
    [member.request, personal.id],
    [owner.request, memberPersonal.id],
    [actors.outsider.request, shared.id],
  ] as const) {
    for (const action of ["remove", "disconnect", "rotate", "probe", "connect", "assign"]) {
      let input = {};
      if (action === "rotate") input = { secret: "replacement" };
      if (action === "assign") input = { agentId: memberAgent, enabled: true };
      const response = await mutation(request, connectionId, action, input);
      expect(response.status(), `Guessed private connection cannot ${action}`).toBe(404);
    }
  }
  const forbiddenRotate = await mutation(member.request, shared.id, "rotate", {
    secret: "member-cannot-rotate",
  });
  expect(forbiddenRotate.status()).toBe(404);
  const forbiddenPublish = await member.request.post(managementPath, {
    headers,
    data: {
      name: "Not a publisher",
      tier: "workspace",
      endpoint: "https://mcp.example.com/mcp",
      auth: "none",
      tools: ["read_record"],
    },
  });
  expect(forbiddenPublish.status()).toBe(404);
});

test("managed management requires authentication, a trusted origin and bounded remote configuration", async ({
  actors,
  workspace,
  request: anonymous,
}) => {
  const [owner] = await workspace(actors.owner);
  const data = {
    name: "Boundary",
    tier: "personal",
    endpoint: "https://mcp.example.com/mcp",
    auth: "none",
    tools: ["read_record"],
  };
  expect((await anonymous.get(managementPath)).status()).toBe(401);
  expect((await anonymous.post(managementPath, { headers, data })).status()).toBe(401);
  const stalePath = `${managementPath}?organizationId=${actors.outsider.organizationId}`;
  expect((await owner.request.get(stalePath)).status()).toBe(403);
  expect((await owner.request.post(stalePath, { headers, data })).status()).toBe(403);
  expect(
    (
      await owner.request.post(managementPath, {
        headers: { origin: "https://untrusted.example" },
        data,
      })
    ).status(),
  ).toBe(403);
  for (const endpoint of [
    "http://mcp.example.com/mcp",
    "https://user:password@mcp.example.com/mcp",
    "https://127.0.0.1/mcp",
    "https://169.254.169.254/mcp",
  ]) {
    const response = await owner.request.post(managementPath, {
      headers,
      data: { ...data, endpoint },
    });
    expect(response.status(), `Reject unsafe endpoint ${endpoint}`).toBe(400);
  }
  const local = await owner.request.post(managementPath, {
    headers,
    data: { ...data, command: "sh", args: ["-c", "env"] },
  });
  expect(local.status()).toBe(400);
  expect((await connections(owner.request)).connections).toEqual([]);
});

test("assignments cannot target another user's agent and removing an assignment preserves the connection", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const connection = await createConnection(owner.request, { tier: "workspace" });
  const ownerAgent = await agent(owner.request, crypto.randomUUID());
  const memberAgent = await agent(member.request, crypto.randomUUID());
  expect(
    (
      await mutation(owner.request, connection.id, "assign", {
        agentId: memberAgent,
        enabled: true,
      })
    ).status(),
  ).toBe(404);
  const assign = (enabled: boolean) =>
    mutation(owner.request, connection.id, "assign", { agentId: ownerAgent, enabled });
  expect((await assign(true)).ok()).toBe(true);
  expect(
    (await connections(owner.request)).connections.find((row) => row.id === connection.id)
      ?.agentIds,
  ).toEqual([ownerAgent]);
  expect((await assign(false)).ok()).toBe(true);
  expect(
    (await connections(owner.request)).connections.find((row) => row.id === connection.id),
  ).toMatchObject({ agentIds: [], connected: true });
});
