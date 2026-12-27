import { concurrently, rejected, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { sharedTasks } from "../test-support/tasks";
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
  const { open, closed, visible, secret } = await sharedTasks(owner, member, "view");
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
    ...[Array.from({ length: 51 }, () => crypto.randomUUID())].map(
      (invalid) => async () => expect((await labels(member, invalid)).status()).toBe(400),
    ),
  );
});
