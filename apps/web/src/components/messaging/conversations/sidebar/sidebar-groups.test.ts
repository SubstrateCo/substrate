import { sidebarGroups } from "./sidebar-groups";
import type { Conversation } from "@/lib/messaging/conversations";
import { expect, test } from "bun:test";

test("file each conversation once, falling back to built-ins for deleted sections", () => {
  const sections = Array.from({ length: 10 }, (_, i) => ({ id: `${i}`, name: `Group ${i}` }));
  let reads = 0;
  const conversations = Array.from(
    { length: 100 },
    (_, i) =>
      // SAFETY: grouping and manual ordering read only these conversation fields.
      ({
        id: `${i}`,
        kind: i === 99 ? "dm" : "channel",
        partner: i === 98,
        sidebarSortKey: `${1000 - i}`.padStart(4, "0"),
        get sidebarSectionId() {
          reads++;
          return i < 90 ? `${i % 10}` : "removed";
        },
      }) as Conversation,
  );
  const groups = sidebarGroups(conversations, sections);
  expect(groups[0]!.items.map((item) => item.id)).toEqual([
    "80",
    "70",
    "60",
    "50",
    "40",
    "30",
    "20",
    "10",
    "0",
  ]);
  expect(groups.slice(-3).map((group) => [group.key, group.items.length])).toEqual([
    ["channel", 8],
    ["partner", 1],
    ["dm", 1],
  ]);
  expect(reads).toBeLessThanOrEqual(conversations.length);
});
