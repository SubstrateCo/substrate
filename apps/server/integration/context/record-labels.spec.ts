import { concurrently, rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

type Label = { id: string; type: string; title: string; location: string | null };

const labels = (
  actor: Actor,
  ids: string[],
  organizationId = actor.organizationId,
  origin = appOrigin,
) =>
  actor.request.post("/api/v1/context/record-labels", {
    headers: { origin },
    data: { organizationId, ids },
  });

test("record labels name only records the caller can open, in their own workspace", async ({
  actors: { owner: sharedOwner, member: sharedMember, outsider },
  workspace,
  request: anonymous,
}) => {
  const [owner, member] = await workspace(sharedOwner, sharedMember);
  const [open, closed] = await Promise.all([
    tasks.create(owner, { action: "createProject", name: "Open work" }),
    tasks.create(owner, { action: "createProject", name: "Closed work" }),
  ]);
  const [visible, secret, detail] = await Promise.all([
    tasks.create(owner, {
      action: "createTask",
      projectEntityId: open,
      title: "Visible task",
    }),
    tasks.create(owner, {
      action: "createTask",
      projectEntityId: closed,
      title: "Undisclosed acquisition",
    }),
    tasks.project(owner, open).then(result<{ actors: { entityId: string; name: string }[] }>),
  ]);
  const memberActor = detail.actors.find((actor) => actor.name === member.name)!.entityId;
  await result(
    await tasks.write(owner, {
      action: "share",
      projectEntityId: open,
      actorEntityId: memberActor,
      level: "view",
    }),
  );
  const ids = [open, visible, closed, secret, crypto.randomUUID()];

  await concurrently(
    async () => {
      const shown = await result<{ items: Label[] }>(await labels(member, ids));
      expect(shown.items).toEqual([
        { id: open, type: "project", title: "Open work", location: null, conversationId: null },
        { id: visible, type: "task", title: "Visible task", location: open, conversationId: null },
      ]);
      expect(JSON.stringify(shown)).not.toContain("Undisclosed acquisition");
      expect(JSON.stringify(shown)).not.toContain(closed);
    },
    async () =>
      expect((await result<{ items: Label[] }>(await labels(outsider, ids))).items).toEqual([]),
    async () => rejected(await labels(outsider, ids, owner.organizationId), ["Closed work"]),
    async () =>
      expect(
        (
          await anonymous.post("/api/v1/context/record-labels", {
            headers: { origin: appOrigin },
            data: { organizationId: owner.organizationId, ids },
          })
        ).status(),
      ).toBe(401),
    async () =>
      expect(
        (await labels(member, ids, undefined, "https://untrusted.example.test")).status(),
      ).toBe(403),
    ...[[], ["not-a-uuid"], Array.from({ length: 51 }, () => crypto.randomUUID())].map(
      (invalid) => async () => expect((await labels(member, invalid)).status()).toBe(400),
    ),
  );
});
