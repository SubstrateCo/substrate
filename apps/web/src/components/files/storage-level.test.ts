import { storageAmount, storageMeter } from "./storage-level";
import { describe, expect, test } from "bun:test";

const GB = 1024 ** 3;
const meter = (usedBytes: number, quotaBytes = 30 * GB) => storageMeter({ usedBytes, quotaBytes });

describe("storage meter", () => {
  test("rounding never shows 0% while something is stored", () => {
    expect(meter(0)).toEqual({ bar: 0, percent: 0, level: "normal" });
    expect(meter(1).percent).toBe(1);
    expect(meter(0.004 * 30 * GB).percent).toBe(1);
  });

  test("rounding never shows 100% before the quota is reached", () => {
    expect(meter(30 * GB - 1).percent).toBe(99);
    expect(meter(0.996 * 30 * GB).percent).toBe(99);
    expect(meter(30 * GB).percent).toBe(100);
  });

  test("between the edges the percent rounds to the nearest whole number", () => {
    expect(meter(3.2 * GB).percent).toBe(11);
    expect(meter(0.505 * 30 * GB).percent).toBe(51);
  });

  test("warns from 90% and is full only at the quota", () => {
    expect(meter(0.899 * 30 * GB).level).toBe("normal");
    expect(meter(0.9 * 30 * GB).level).toBe("warning");
    expect(meter(30 * GB - 1).level).toBe("warning");
    expect(meter(30 * GB).level).toBe("full");
  });

  test("over the quota the bar stays full and the percent shows the real share", () => {
    // A removed member can leave 15 GB in a 10 GB quota.
    expect(meter(15 * GB, 10 * GB)).toEqual({ bar: 100, percent: 150, level: "full" });
    expect(meter(10 * GB + 1, 10 * GB).percent).toBe(100);
  });

  test("a quota of zero is full once anything is stored", () => {
    expect(meter(0, 0)).toEqual({ bar: 0, percent: 0, level: "normal" });
    expect(meter(5, 0)).toEqual({ bar: 100, percent: 100, level: "full" });
  });
});

test("amounts use the largest unit with at most one decimal", () => {
  expect(storageAmount(3.2 * GB)).toBe("3.2 GB");
  expect(storageAmount(30 * GB)).toBe("30 GB");
  expect(storageAmount(1.5 * 1024 ** 2)).toBe("1.5 MB");
  expect(storageAmount(500)).toBe("500 B");
});
