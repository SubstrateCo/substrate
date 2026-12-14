import { badgeLabel } from "@substrate/contracts/attention";

import { createAttentionBadge, createBadgeArtwork } from "./badge.ts";
import { expect, test } from "bun:test";

test("empty badges load no artwork and 100 capped counts render once with exact descriptions", () => {
  let loads = 0;
  let renders = 0;
  const artwork = createBadgeArtwork(
    () => ++loads,
    (atlas, label) => {
      renders++;
      return `${atlas}:${label}`;
    },
  );
  const changes: [string | null, string][] = [];
  const badge = createAttentionBadge((label, description) => {
    changes.push([artwork(label), description]);
  });
  badge.clear();
  expect(loads).toBe(0);
  for (let count = 100; count < 200; count++) badge.set(count);
  expect(renders).toBe(1);
  expect(changes.at(-1)).toEqual(["1:99+", "199 items need your attention"]);
  badge.set(7);
  expect(changes.at(-1)).toEqual(["1:7", "7 items need your attention"]);
  badge.clear();
  expect(changes.at(-1)).toEqual([null, ""]);
  expect(loads).toBe(1);
});

test("badge labels clear at zero and cap only the visible count", () => {
  expect(badgeLabel(0)).toBe("");
  expect(badgeLabel(6)).toBe("6");
  expect(badgeLabel(99)).toBe("99");
  expect(badgeLabel(100)).toBe("99+");
});

test("focus does not clear attention; zero clears it and restores exact accessible counts", () => {
  const changes: { label: string; description: string }[] = [];
  const badge = createAttentionBadge((label, description) => changes.push({ label, description }));
  badge.set(6);
  badge.set(6);
  badge.set(120);
  badge.clear();
  expect(changes).toEqual([
    { label: "6", description: "6 items need your attention" },
    { label: "99+", description: "120 items need your attention" },
    { label: "", description: "" },
  ]);
});
