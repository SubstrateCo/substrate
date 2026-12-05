import { hasOlder, joinHistory, maxHistoryPages, withNewer, withOlder } from "./history-window";
import { historyPageSize } from "./new-messages";
import { describe, expect, it } from "bun:test";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));
const ids = (list: { id: string }[] | undefined) => list?.map((row) => row.id);

describe("message history window", () => {
  it("shows the latest page when no page is fixed", () => {
    expect(joinHistory([], rows("a", "b"))).toEqual({ rows: rows("a", "b"), live: true });
  });

  it("joins the latest page after the newest fixed message and skips repeated messages", () => {
    const joined = joinHistory([rows("a", "b"), rows("b", "c")], rows("b", "c", "d"));
    expect(ids(joined.rows)).toEqual(["a", "b", "c", "d"]);
    expect(joined.live).toBe(true);
  });

  it("does not join a latest page that has moved past the fixed pages", () => {
    const joined = joinHistory([rows("a", "b")], rows("x", "y"));
    expect(ids(joined.rows)).toEqual(["a", "b"]);
    expect(joined.live).toBe(false);
  });

  it("shows loaded pages while an edge page loads, and nothing before any page loads", () => {
    expect(ids(joinHistory([undefined, rows("c")], undefined).rows)).toEqual(["c"]);
    expect(joinHistory([undefined], rows("a")).rows).toBeUndefined();
  });

  it("fixes the latest page when the first older page loads, so new messages stay joined", () => {
    const pages = withOlder([], rows("m", "n"));
    expect(pages).toEqual([{ beforeMessageId: "m" }, { aroundMessageId: "n" }]);
    const joined = joinHistory([rows("k", "l"), rows("m", "n")], rows("m", "n", "o"));
    expect(ids(joined.rows)).toEqual(["k", "l", "m", "n", "o"]);
  });

  it("drops the newest pages past the limit when loading older, and the oldest when loading newer", () => {
    let pages = withOlder([], rows("p0", "p1"));
    for (let index = 0; index < maxHistoryPages; index++)
      pages = withOlder(pages, rows(`older-${index}`));
    expect(pages).toHaveLength(maxHistoryPages);
    expect(pages[0]).toEqual({ beforeMessageId: `older-${maxHistoryPages - 1}` });
    expect(pages).not.toContainEqual({ aroundMessageId: "p1" });
    pages = withNewer(pages, { id: "newest" });
    expect(pages).toHaveLength(maxHistoryPages);
    expect(pages.at(-1)).toEqual({ startAfterMessageId: "newest" });
    expect(pages[0]).toEqual({ beforeMessageId: `older-${maxHistoryPages - 2}` });
  });

  it("expects older messages after a full page or before a page that starts after a message", () => {
    const full = Array.from({ length: historyPageSize }, (_, index) => ({ id: `${index}` }));
    expect(hasOlder(undefined, full)).toBe(true);
    expect(hasOlder({ beforeMessageId: "x" }, rows("a"))).toBe(false);
    expect(hasOlder({ startAfterMessageId: "x" }, rows("a"))).toBe(true);
  });
});
