import type { ReadWriteLevel } from "@substrate/contracts/access/levels";

import { result, tasks } from "./api";
import type { Actor } from "./fixtures";

export async function sharedTasks(owner: Actor, member: Actor, level: ReadWriteLevel) {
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
      level,
    }),
  );
  return { open, closed, visible, secret, memberActor };
}
