import type { HarnessKind, HarnessModelCatalog } from "@substrate/contracts/harness-runtime";

import { pinCatalogs } from "./pinned-catalogs";
import { expect, test } from "bun:test";

const catalog = (harness: HarnessKind, id: string): HarnessModelCatalog => ({
  harness,
  status: "ready",
  models: [{ id, name: id }],
});

test("keeps the shown catalog while open when a refetch brings a new one", () => {
  const first = catalog("claude", "sonnet");
  const pinned = pinCatalogs({}, [{ harness: "claude", catalog: first }], true);
  const refetched = catalog("claude", "opus");
  const next = pinCatalogs(pinned, [{ harness: "claude", catalog: refetched }], true);
  expect(next).toBe(pinned);
  expect(next.claude).toBe(first);
});

test("fills in a harness whose catalog arrives after the picker opened", () => {
  const claude = catalog("claude", "sonnet");
  const pinned = pinCatalogs(
    {},
    [
      { harness: "claude", catalog: claude },
      { harness: "codex", catalog: undefined },
    ],
    true,
  );
  const codex = catalog("codex", "gpt");
  const next = pinCatalogs(
    pinned,
    [
      { harness: "claude", catalog: catalog("claude", "opus") },
      { harness: "codex", catalog: codex },
    ],
    true,
  );
  expect(next).toEqual({ claude, codex });
});

test("lets go of every catalog when the picker closes", () => {
  const pinned = pinCatalogs({}, [{ harness: "claude", catalog: catalog("claude", "a") }], true);
  expect(pinCatalogs(pinned, [], false)).toEqual({});
});
