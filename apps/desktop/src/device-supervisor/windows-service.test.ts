import { verifyWindowsDeviceService } from "./windows-service.ts";
import { test } from "bun:test";
import { doesNotReject, rejects } from "node:assert/strict";

const expected = {
  executable: "C:\\Program Files\\Substrate\\resources\\agent-device\\substrate-device.exe",
  dataDir: "C:\\Users\\Owner\\AppData\\Roaming\\Substrate\\devices\\owner",
  apiUrl: "https://api.example",
  bootstrapFile: "C:\\Users\\Owner\\AppData\\Roaming\\Substrate\\devices\\owner\\bootstrap-token",
};
const task = {
  executable: expected.executable,
  arguments:
    '"serve" "--data-dir" "C:\\Users\\Owner\\AppData\\Roaming\\Substrate\\devices\\owner" "--api-url" "https://api.example" "--local-bootstrap-file" "C:\\Users\\Owner\\AppData\\Roaming\\Substrate\\devices\\owner\\bootstrap-token"',
  userId: "S-1-5-21-1000",
  currentUserId: "S-1-5-21-1000",
};

test("the current Windows user's exact bundled task passes update ownership verification", async () => {
  await doesNotReject(verifyWindowsDeviceService(expected, async () => JSON.stringify(task)));
});

test("an owned task can be verified locally without a live platform session", async () => {
  await doesNotReject(
    verifyWindowsDeviceService(
      {
        executable: expected.executable,
        dataDir: expected.dataDir,
        bootstrapFile: expected.bootstrapFile,
      },
      async () => JSON.stringify(task),
    ),
  );
});

for (const [label, change] of [
  ["another Windows user", { userId: "S-1-5-21-2000" }],
  ["an external executable", { executable: "C:\\Tools\\substrate-device.exe" }],
  ["another Substrate account", { arguments: task.arguments.replaceAll("\\owner", "\\other") }],
  ["another platform", { arguments: task.arguments.replace("api.example", "other.example") }],
  ["extra arguments", { arguments: `${task.arguments} "--port" "9999"` }],
] as const) {
  test(`update ownership verification rejects ${label}`, async () => {
    await rejects(
      verifyWindowsDeviceService(expected, async () => JSON.stringify({ ...task, ...change })),
      /not this shell's device service/,
    );
  });
}

test("an unreadable task cannot be treated as a verified shell service", async () => {
  await rejects(
    verifyWindowsDeviceService(expected, async () => {
      throw new Error("Task query failed");
    }),
    /Task query failed/,
  );
});
