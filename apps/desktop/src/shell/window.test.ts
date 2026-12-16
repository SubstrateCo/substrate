import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

async function scenario(name: string) {
  const child = Bun.spawn(
    [process.execPath, fileURLToPath(new URL("./window.test-helper.ts", import.meta.url)), name],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`Meeting window scenario failed: ${stderr}`);
  return JSON.parse(stdout);
}

test.concurrent("tray startup requests no paint and only the workspace pauses hidden frames", async () => {
  expect(await scenario("tray")).toEqual({
    startupPaint: false,
    throttleWorkspace: true,
    throttleMeeting: false,
  });
});

test.concurrent("refreshing the workspace does not destroy its meeting", async () => {
  expect(await scenario("refresh")).toEqual({ destroyed: false, registered: true });
});

test.concurrent("the meeting opts out of Electron's opener teardown", async () => {
  expect(await scenario("open")).toEqual({ action: "allow", outlivesOpener: true });
});

test.concurrent("closing the workspace after a reload destroys its meeting and clears registration", async () => {
  expect(await scenario("close")).toEqual({ destroyed: true, registered: false });
});

test.concurrent("meeting refresh shortcuts are blocked without blocking other input", async () => {
  expect(await scenario("shortcuts")).toEqual({
    blocked: ["F5", "Control+R", "Control+Shift+R", "Meta+R", "Meta+Shift+R"],
    allowed: ["R", "Control+C", "Alt+R"],
  });
});

test.concurrent("a late close from an older meeting cannot unregister its replacement", async () => {
  expect(await scenario("replace")).toEqual({ registered: true });
});
