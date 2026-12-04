import type { Notification } from "../notification-item";

const direct = new Set(["dm", "agent_dm"]);

/** What happened in an update, as "<people> <action> <place>". Direct messages name no place. */
export function updateSummary(
  item: Pick<Notification, "kind" | "actorName" | "otherActorCount" | "source">,
) {
  const actor = item.actorName ?? "Someone";
  const others = item.otherActorCount ?? 0;
  let people = actor;
  if (others === 1) people = `${actor} and 1 other`;
  else if (others > 1) people = `${actor} and ${others} others`;
  if (item.source.kind === "record") return { people, action: "assigned you", place: true };
  if (direct.has(item.source.kind)) return { people, action: "sent you a message", place: false };
  const action = {
    mention: "mentioned you in",
    reply: "replied in a thread in",
    message: "posted in",
    assignment: "replied in a thread in",
  }[item.kind];
  return { people, action, place: true };
}
