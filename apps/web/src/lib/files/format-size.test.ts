import { formatFileSize, formatStorageAmount, formatStorageBytes } from "./format-size";
import { describe, expect, test } from "bun:test";

describe("formatFileSize", () => {
  test("formats null, bytes, kibibytes, and mebibytes", () => {
    expect(formatFileSize(null)).toBe("—");
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(1023)).toBe("1023 B");
    expect(formatFileSize(1024)).toBe("1 KiB");
    expect(formatFileSize(1025)).toBe("2 KiB");
    expect(formatFileSize(1024 * 1024 - 1)).toBe("1024 KiB");
    expect(formatFileSize(1024 * 1024)).toBe("1.0 MiB");
    expect(formatFileSize(1.5 * 1024 * 1024)).toBe("1.5 MiB");
  });
});

describe("formatStorageAmount", () => {
  test("formats bytes in the largest fitting unit without trailing .0", () => {
    expect(formatStorageAmount(0)).toBe("0 B");
    expect(formatStorageAmount(512)).toBe("512 B");
    expect(formatStorageAmount(1024)).toBe("1 KB");
    expect(formatStorageAmount(1.5 * 1024 ** 2)).toBe("1.5 MB");
    expect(formatStorageAmount(3.2 * 1024 ** 3)).toBe("3.2 GB");
    expect(formatStorageAmount(30 * 1024 ** 3)).toBe("30 GB");
  });
});

describe("formatStorageBytes", () => {
  test("formats singular, plural, KB, MB, and GB with exact byte counts", () => {
    expect(formatStorageBytes(0)).toBe("0 bytes");
    expect(formatStorageBytes(1)).toBe("1 byte");
    expect(formatStorageBytes(1023)).toBe(`${(1023).toLocaleString()} bytes`);
    expect(formatStorageBytes(2048)).toBe(`2 KB (${(2048).toLocaleString()} bytes)`);
    expect(formatStorageBytes(1024 ** 2)).toBe(`1 MB (${(1024 ** 2).toLocaleString()} bytes)`);
    expect(formatStorageBytes(1024 ** 3)).toBe(`1 GB (${(1024 ** 3).toLocaleString()} bytes)`);
  });
});
