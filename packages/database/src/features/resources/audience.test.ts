import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("changing general access preserves grants and rejects stale changes and non-owners", async () => {
  const owner = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const { entityId } = await owner.projects.create({ name: "Launch" });
  await owner.projects.share(entityId, f.bob, "comment");
  const open = { expectedWorkspaceLevel: null, workspaceLevel: "edit" } as const;
  await owner.permissions.changeAudience(entityId, open);
  expect((await bob.projects.getDetail(entityId)).level).toBe("edit");
  const close = { expectedWorkspaceLevel: "edit", workspaceLevel: null } as const;
  expect(await rejection(bob.permissions.changeAudience(entityId, close))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      owner.permissions.changeAudience(entityId, { ...open, workspaceLevel: "view" }),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(await bob.permissions.audience(entityId)).toEqual({ workspaceLevel: "edit" });
  await owner.permissions.changeAudience(entityId, close);
  expect((await bob.projects.getDetail(entityId)).level).toBe("comment");
  await owner.projects.archive(entityId);
  expect(await rejection(owner.permissions.changeAudience(entityId, open))).toBeInstanceOf(
    ValidationError,
  );
});

test("making a project private cannot strand an assignee or change a child's audience", async () => {
  const owner = f.forActor(f.alice);
  const { entityId } = await owner.projects.create({ name: "Team", audience: "workspace_view" });
  const task = await owner.tasks.create({
    projectEntityId: entityId,
    title: "Review",
    assigneeActorEntityId: f.bob,
  });
  const close = { expectedWorkspaceLevel: "view", workspaceLevel: null } as const;
  expect(await rejection(owner.permissions.changeAudience(task.entityId, close))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(owner.permissions.changeAudience(entityId, close))).toBeInstanceOf(
    ValidationError,
  );
  expect(await f.accessLevel(f.bob, task.entityId)).toBe("view");
  await owner.projects.share(entityId, f.bob, "edit");
  await owner.permissions.changeAudience(entityId, close);
  expect(await f.accessLevel(f.bob, task.entityId)).toBe("edit");
});
