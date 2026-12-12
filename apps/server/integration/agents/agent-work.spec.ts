import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import { sessionKeys } from "@substrate/contracts/agent-work";

import { claimOne, host, registerDevice } from "../test-support/agent-work";
import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const origin = appOrigin;

test("only the owner's home desktop claims work, and only the owner sees and answers requests", async ({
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
    headers: { "x-substrate-installation": installationId, origin },
    data: { name: "Research", instructions: "Help", harness: "claude", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const agentId: string = (await saved.json()).data.id;
  const dm = await owner.post("/api/v1/messaging/conversations", {
    headers: { origin },
    data: { organizationId: workspace.id, kind: "agent_dm", agentIds: [agentId] },
  });
  expect(dm.ok()).toBe(true);
  const conversationId: string = (await dm.json()).data.id;
  const sent = await owner.post("/api/v1/messaging/messages", {
    headers: { origin },
    data: { organizationId: workspace.id, conversationId, body: "Check the build" },
  });
  expect(sent.ok()).toBe(true);
  const messageId: string = (await sent.json()).data.id;

  const home = host(owner, workspace.id, installationId);
  await concurrently(
    async () =>
      expect((await host(anonymous, workspace.id, installationId)("host/reconcile")).status()).toBe(
        401,
      ),
    async () =>
      expect((await host(other, workspace.id, installationId)("host/reconcile")).status()).toBe(
        404,
      ),
    async () =>
      expect(
        (await host(other, otherWorkspace.id, installationId)("host/reconcile")).status(),
      ).toBe(404),
  );
  const claimed = await claimOne(home);
  expect(claimed.session.key).toBe(sessionKeys.dm(conversationId));
  const sources = await (await home("device/sources", { messageIds: [messageId] })).json();
  expect(sources.data.messages[0]).toMatchObject({ body: "Check the build" });
  expect((await home(`host/turns/${claimed.turn.id}/start`, { attempt: 1 })).ok()).toBe(true);

  const asked = await owner.post("/api/v1/mcp/call", {
    headers: { origin, "x-substrate-installation": installationId },
    data: {
      organizationId: workspace.id,
      agentId,
      turn: { turnId: claimed.turn.id, attempt: 1 },
      tool: "reply",
      input: {
        requestId: crypto.randomUUID(),
        body: "Which branch?",
        ask: { question: "Which branch?" },
      },
    },
  });
  expect(asked.ok()).toBe(true);
  const questionId: string = (await asked.json()).data.questionId;
  const finished = await home(`host/turns/${claimed.turn.id}/finish`, {
    attempt: 1,
    status: "completed",
    outcome: "asked",
  });
  expect(finished.ok()).toBe(true);
  const answer = { type: "questions", answers: { answer: ["main"] } };
  const respond = (request: typeof owner, organizationId: string) =>
    request.post(`/api/v1/agent-work/requests/${questionId}/respond`, {
      headers: { origin },
      data: { organizationId, response: answer },
    });
  await concurrently(
    async () => {
      const needsYou = await (
        await owner.get(`/api/v1/agent-work/needs-you?organizationId=${workspace.id}`)
      ).json();
      expect(needsYou.data.requests.map((request: { id: string }) => request.id)).toEqual([
        questionId,
      ]);
    },
    async () => {
      const otherNeedsYou = await (
        await other.get(`/api/v1/agent-work/needs-you?organizationId=${otherWorkspace.id}`)
      ).json();
      expect(otherNeedsYou.data.requests).toEqual([]);
    },
    async () =>
      expect(
        (
          await owner.get(`/api/v1/agent-work/needs-you?organizationId=${otherWorkspace.id}`)
        ).status(),
      ).toBe(403),
    async () => expect((await respond(other, otherWorkspace.id)).status()).toBe(404),
  );
  expect((await respond(owner, workspace.id)).ok()).toBe(true);
  expect((await respond(owner, workspace.id)).status()).toBe(409);
  expect((await claimOne(home)).session.key).toBe(sessionKeys.dm(conversationId));
});

test("only the home desktop's turn runs tools, and a left conversation's requests are placeholders", async ({
  actors,
  workspace: createWorkspace,
}) => {
  const [scopedOwner, scopedMember] = await createWorkspace(actors.owner, actors.member);
  const owner = scopedOwner.request;
  const member = scopedMember.request;
  const workspace = { id: scopedOwner.organizationId };
  const emails = { owner: actors.owner.email };
  const suffix = crypto.randomUUID();

  const home = crypto.randomUUID();
  const other = crypto.randomUUID();
  await Promise.all([registerDevice(owner, home), registerDevice(owner, other)]);

  const saved = await owner.post("/api/v1/agents/actors/save", {
    headers: { "x-substrate-installation": home, origin },
    data: { name: "Research", instructions: "Help", harness: "claude", enabled: true },
  });
  expect(saved.ok()).toBe(true);
  const agentId: string = (await saved.json()).data.id;

  const secret = `secret-${suffix}`;
  const channel = await member.post("/api/v1/messaging/conversations", {
    headers: { origin },
    data: {
      organizationId: workspace.id,
      kind: "channel",
      name: secret,
      private: true,
      emails: [emails.owner],
    },
  });
  expect(channel.ok()).toBe(true);
  const conversationId: string = (await channel.json()).data.id;
  const root = await member.post("/api/v1/messaging/messages", {
    headers: { origin },
    data: { organizationId: workspace.id, conversationId, body: `${secret} root` },
  });
  expect(root.ok()).toBe(true);
  const rootId: string = (await root.json()).data.id;
  const dm = await owner.post("/api/v1/messaging/conversations", {
    headers: { origin },
    data: { organizationId: workspace.id, kind: "agent_dm", agentIds: [agentId] },
  });
  expect(dm.ok()).toBe(true);
  const dmId: string = (await dm.json()).data.id;
  const ask = await owner.post("/api/v1/messaging/messages", {
    headers: { origin },
    data: { organizationId: workspace.id, conversationId: dmId, body: "Ask in the thread" },
  });
  expect(ask.ok()).toBe(true);
  const claimed = await claimOne(host(owner, workspace.id, home));
  expect(claimed.session.key).toBe(sessionKeys.dm(dmId));

  const call = (
    installationId: string | undefined,
    tool: WorkspaceApiRequest["tool"],
    input: WorkspaceApiRequest["input"],
  ) =>
    owner.post("/api/v1/mcp/call", {
      headers: installationId ? { origin, "x-substrate-installation": installationId } : { origin },
      data: {
        organizationId: workspace.id,
        agentId,
        turn: { turnId: claimed.turn.id, attempt: claimed.turn.attempt },
        tool,
        input,
      },
    });
  const report = () => ({
    requestId: crypto.randomUUID(),
    to: { conversationId, threadId: rootId },
    body: `${secret} body`,
  });
  expect((await call(home, "list_projects", {})).status()).toBe(409);
  const started = await host(
    owner,
    workspace.id,
    home,
  )(`host/turns/${claimed.turn.id}/start`, {
    attempt: claimed.turn.attempt,
  });
  expect(started.ok()).toBe(true);
  await concurrently(
    async () => expect((await call(other, "reply", report())).status()).toBe(404),
    async () => expect((await call(undefined, "reply", report())).status()).toBe(404),
    async () => expect((await call(other, "list_projects", {})).status()).toBe(404),
  );
  const schedule = {
    name: "Decision review",
    prompt: "Summarize decisions.",
    cron: "0 */6 * * *",
    timezone: "UTC",
  };
  expect((await call(home, "create_routine", schedule)).status()).toBe(400);
  const createdRoutine = await owner.post("/api/v1/agent-work/routines", {
    headers: { origin },
    data: {
      organizationId: workspace.id,
      agentId,
      ...schedule,
      enabled: true,
      destination: null,
    },
  });
  expect(createdRoutine.ok()).toBe(true);
  const routine = (await createdRoutine.json()).data;
  expect(routine).toMatchObject({ revision: 1, approvedRevision: 1 });
  const routinesPath = `/api/v1/agent-work/agents/${agentId}/routines?organizationId=${workspace.id}`;
  const approvePath = `/api/v1/agent-work/routines/${routine.id}/approve`;
  await concurrently(
    async () => {
      const ownerRoutines = await owner.get(routinesPath);
      expect(ownerRoutines.ok()).toBe(true);
      expect((await ownerRoutines.json()).data).toMatchObject([
        { id: routine.id, revision: 1, approvedRevision: 1 },
      ]);
    },
    async () => expect((await member.get(routinesPath)).status()).toBe(404),
    async () =>
      expect(
        (
          await member.post(approvePath, {
            headers: { origin },
            data: { organizationId: workspace.id, revision: 1 },
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (
          await owner.post(approvePath, {
            headers: { origin },
            data: { organizationId: workspace.id, revision: 2 },
          })
        ).status(),
      ).toBe(409),
    async () => {
      const stale = await owner.post("/api/v1/mcp/call", {
        headers: { origin, "x-substrate-installation": home },
        data: {
          organizationId: workspace.id,
          agentId,
          turn: { turnId: claimed.turn.id, attempt: claimed.turn.attempt + 1 },
          tool: "list_projects",
          input: {},
        },
      });
      expect(stale.status()).toBe(409);
    },
  );
  const opened = await owner.post("/api/v1/agent-work/device/requests", {
    headers: { origin, "x-substrate-installation": home },
    data: {
      organizationId: workspace.id,
      installationId: home,
      turnId: claimed.turn.id,
      epoch: 0,
      kind: "permission",
      mode: "blocking",
      nativeRequestId: crypto.randomUUID(),
      conversationId,
      threadId: rootId,
      anchorMessageId: rootId,
      payload: {
        type: "approval",
        title: `${secret} permission`,
        detail: `${secret} detail`,
        options: [
          { id: "allow", label: "Approve", style: "approve" },
          { id: "deny", label: "Decline", style: "deny" },
        ],
      },
    },
  });
  expect(opened.ok()).toBe(true);

  expect(
    (
      await owner.post("/api/v1/messaging/conversations/leave", {
        headers: { origin },
        data: { organizationId: workspace.id, conversationId },
      })
    ).ok(),
  ).toBe(true);
  const needsYou = await (
    await owner.get(`/api/v1/agent-work/needs-you?organizationId=${workspace.id}`)
  ).json();
  expect(needsYou.data.requests).toHaveLength(1);
  for (const request of needsYou.data.requests) {
    expect(request.place).toEqual({ access: "hidden" });
    for (const field of ["sessionKey", "payload", "response", "proposal"])
      expect(request).not.toHaveProperty(field);
  }
  const text = JSON.stringify(needsYou);
  for (const hidden of [secret, conversationId, rootId]) expect(text).not.toContain(hidden);
});
