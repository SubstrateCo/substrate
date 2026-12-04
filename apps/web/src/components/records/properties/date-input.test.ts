import { parseRecordDate } from "./date-input";
import { describe, expect, it } from "bun:test";

describe("record date shortcuts", () => {
  const today = new Date(2026, 10, 10);
  it("uses local calendar days for shortcuts", () => {
    expect(parseRecordDate("tomorrow", today)).toBe("2026-11-11");
    expect(parseRecordDate("fri", today)).toBe("2026-11-13");
    expect(parseRecordDate("nov 20", today)).toBe("2026-11-20");
    expect(parseRecordDate("jan 1", today)).toBe("2027-01-01");
  });
  it("rejects invalid dates rather than rolling them over", () => {
    expect(parseRecordDate("feb 30", today)).toBeUndefined();
    expect(parseRecordDate("2026-02-30", today)).toBeUndefined();
    expect(parseRecordDate("nonsense", today)).toBeUndefined();
  });
});
