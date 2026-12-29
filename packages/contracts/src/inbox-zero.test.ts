import { defaultInboxConfig, inboxConfig, type InboxSource } from "./inbox-zero.ts";
import { expect, test } from "bun:test";

test("Inbox Zero allows narrower project rules but rejects repeated IDs and duplicate scopes", () => {
  const all = defaultInboxConfig.sources[0]!;
  const project: InboxSource = {
    id: crypto.randomUUID(),
    name: "Launch",
    enabled: true,
    kind: "tasks",
    projectId: crypto.randomUUID(),
  };
  const valid = (other: InboxSource) =>
    inboxConfig.safeParse({ ...defaultInboxConfig, sources: [all, project, other] }).success;
  const another = { ...project, id: crypto.randomUUID(), projectId: crypto.randomUUID() };
  expect(valid(another)).toBe(true);
  expect(valid({ ...another, id: all.id })).toBe(false);
  expect(valid({ ...another, projectId: project.projectId!.toUpperCase() })).toBe(false);
});
