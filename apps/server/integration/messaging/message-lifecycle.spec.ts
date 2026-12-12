import type {
  conversationInput,
  editMessageInput,
  messageInput,
  messageTargetInput,
  removeMemberInput,
} from "@substrate/contracts/messaging/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { claimOne, host, registerDevice } from "../test-support/agent-work";
import { concurrently, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

type Mutation =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof messageInput>, "organizationId">
  | Omit<z.input<typeof editMessageInput>, "organizationId">
  | Omit<z.input<typeof messageTargetInput>, "organizationId">
  | Omit<z.input<typeof removeMemberInput>, "organizationId">;

const write = (actor: Actor, endpoint: string, input: Mutation) =>
  actor.request.post(`/api/v1/messaging/${endpoint}`, {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId, ...input },
  });

async function create(actor: Actor, endpoint: string, input: Mutation) {
  const response = await write(actor, endpoint, input);
  expect(response.ok()).toBe(true);
  const result: ServiceResult<{ id: string }> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

test("edit/delete enforce author and organization boundaries, and tombstones preserve thread navigation", async ({
  actors: { owner, member, outsider },
}) => {
  const channel = await create(owner, "conversations", {
    kind: "channel",
    name: "message-lifecycle",
  });
  const requestId = crypto.randomUUID();
  const root = await create(member, "messages", {
    conversationId: channel.id,
    body: "Original private draft",
    requestId,
  });
  const reply = await create(owner, "messages", {
    conversationId: channel.id,
    body: "Reply remains",
    threadId: root.id,
  });
  await concurrently(
    ...[owner, outsider].flatMap((actor) => [
      async () =>
        expect(
          (await write(actor, "messages/edit", { messageId: root.id, body: "forbidden" })).status(),
        ).toBe(404),
      async () =>
        expect((await write(actor, "messages/delete", { messageId: root.id })).status()).toBe(404),
    ]),
  );
  expect(
    (await write(member, "messages/edit", { messageId: root.id, body: "Revised draft" })).ok(),
  ).toBe(true);
  expect(
    (
      await write(member, "messages", {
        conversationId: channel.id,
        body: "Original private draft",
        requestId,
      })
    ).status(),
  ).toBe(409);
  expect((await write(member, "messages/delete", { messageId: root.id })).ok()).toBe(true);
  expect(
    (
      await write(member, "messages", {
        conversationId: channel.id,
        body: "Original private draft",
        requestId,
      })
    ).status(),
  ).toBe(409);
  const messages = await member.request.get("/api/v1/messaging/messages", {
    params: { organizationId: member.organizationId, conversationId: channel.id },
  });
  expect(
    (await messages.json()).data.find((item: { id: string }) => item.id === root.id),
  ).toMatchObject({
    body: "",
    attachments: [],
    canModify: false,
    deletedAt: expect.any(String),
    replyCount: 1,
  });
  const thread = await member.request.get("/api/v1/messaging/messages", {
    params: {
      organizationId: member.organizationId,
      conversationId: channel.id,
      threadId: root.id,
    },
  });
  expect((await thread.json()).data.map((item: { id: string }) => item.id)).toEqual([reply.id]);
});

test("an agent's owner edits and deletes its messages, and other members cannot", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const installationId = crypto.randomUUID();
  await registerDevice(owner.request, installationId);
  const headers = { origin: appOrigin, "x-substrate-installation": installationId };
  const agent = await result<{ id: string }>(
    await owner.request.post("/api/v1/agents/actors/save", {
      headers,
      data: { name: "Research", instructions: "Help", harness: "claude", enabled: true },
    }),
  );
  const channel = await create(owner, "conversations", {
    kind: "channel",
    name: "agent-messages",
    emails: [member.email],
  });
  await result(
    await owner.request.post("/api/v1/messaging/agents/add", {
      headers,
      data: { organizationId: owner.organizationId, conversationId: channel.id, agentId: agent.id },
    }),
  );
  const root = await create(owner, "messages", { conversationId: channel.id, body: "Status?" });
  const dm = await create(owner, "conversations", { kind: "agent_dm", agentIds: [agent.id] });
  await create(owner, "messages", { conversationId: dm.id, body: "Post the status" });
  const home = host(owner.request, owner.organizationId, installationId);
  const claimed = await claimOne(home);
  const turn = { turnId: claimed.turn.id, attempt: claimed.turn.attempt };
  expect((await home(`host/turns/${turn.turnId}/start`, { attempt: turn.attempt })).ok()).toBe(
    true,
  );
  const proposed = await owner.request.post("/api/v1/mcp/call", {
    headers,
    data: {
      organizationId: owner.organizationId,
      agentId: agent.id,
      turn,
      tool: "reply",
      input: {
        requestId: crypto.randomUUID(),
        to: { conversationId: channel.id, threadId: root.id },
        body: "All green",
      },
    },
  });
  expect(proposed.ok()).toBe(true);
  const pending = await proposed.json();
  expect(pending).toMatchObject({
    success: false,
    error: { code: "APPROVAL_PENDING", requestId: expect.any(String) },
  });
  const thread = async (actor: Actor) =>
    result<{ id: string; body: string; canModify: boolean; deletedAt: string | null }[]>(
      await actor.request.get("/api/v1/messaging/messages", {
        params: {
          organizationId: actor.organizationId,
          conversationId: channel.id,
          threadId: root.id,
        },
      }),
    );
  expect(await thread(member)).toEqual([]);
  const { outcome } = await result<{ outcome: { status: string; result: { messageId: string } } }>(
    await owner.request.post(`/api/v1/agent-work/requests/${pending.error.requestId}/approve`, {
      headers,
      data: { organizationId: owner.organizationId },
    }),
  );
  expect(outcome.status).toBe("executed");
  const posted = outcome.result;
  const read = async (actor: Actor) =>
    (await thread(actor)).find((item) => item.id === posted.messageId);

  expect(await read(member)).toMatchObject({ body: "All green", canModify: false });
  await concurrently(
    async () =>
      expect(
        (
          await write(member, "messages/edit", { messageId: posted.messageId, body: "No" })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (await write(member, "messages/delete", { messageId: posted.messageId })).status(),
      ).toBe(404),
  );

  expect(await read(owner)).toMatchObject({ canModify: true });
  await create(owner, "messages/edit", { messageId: posted.messageId, body: "All green, shipped" });
  expect(await read(member)).toMatchObject({ body: "All green, shipped", deletedAt: null });
  await create(owner, "messages/delete", { messageId: posted.messageId });
  expect(await read(member)).toMatchObject({ body: "", deletedAt: expect.any(String) });
  expect(await read(owner)).toMatchObject({ canModify: false });
});

test("internal member removal revokes private access but not public read access", async ({
  actors: { owner, member, outsider },
}) => {
  // The private and public channels are independent, so both cases run together.
  await concurrently(
    ...[true, false].map((privateChannel) => async () => {
      const channel = await create(owner, "conversations", {
        kind: "channel",
        private: privateChannel,
        name: `removal-${crypto.randomUUID()}`,
        emails: [member.email],
      });
      const sent = await create(member, "messages", {
        conversationId: channel.id,
        body: "Member history remains",
      });
      // The conversation list carries only a channel's agents; its people come from this read.
      const listed = await owner.request.get("/api/v1/messaging/conversations/members", {
        params: { organizationId: owner.organizationId, conversationId: channel.id },
      });
      const members: { name: string; actorId: string }[] = (await listed.json()).data;
      const target = members.find((item) => item.name === member.name)!;
      const host = members.find((item) => item.name === owner.name)!;
      await concurrently(
        async () =>
          expect(
            (
              await write(member, "members/remove", {
                conversationId: channel.id,
                actorId: host.actorId,
              })
            ).status(),
          ).toBe(404),
        async () =>
          expect(
            (
              await write(owner, "members/remove", {
                conversationId: channel.id,
                actorId: host.actorId,
              })
            ).status(),
          ).toBe(404),
        async () =>
          expect(
            (
              await write(outsider, "members/remove", {
                conversationId: channel.id,
                actorId: target.actorId,
              })
            ).status(),
          ).toBe(404),
      );
      const removed = await write(owner, "members/remove", {
        conversationId: channel.id,
        actorId: target.actorId,
      });
      expect(removed.ok()).toBe(true);
      expect((await removed.json()).data).toEqual({ removed: true, accessRevoked: privateChannel });
      const messages = await member.request.get("/api/v1/messaging/messages", {
        params: { organizationId: member.organizationId, conversationId: channel.id },
      });
      expect(messages.status()).toBe(privateChannel ? 404 : 200);
      if (privateChannel) {
        expect(
          (
            await write(member, "messages/edit", { messageId: sent.id, body: "lost access" })
          ).status(),
        ).toBe(404);
        expect((await write(member, "messages/delete", { messageId: sent.id })).status()).toBe(404);
      } else {
        expect((await messages.json()).data[0].body).toBe("Member history remains");
      }
    }),
  );
});
