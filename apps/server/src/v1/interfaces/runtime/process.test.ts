import { runnerCommand } from "./process";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

test("the exact runner process policy denies network, DNS, files and child processes", async () => {
  const child = Bun.spawn(
    runnerCommand(fileURLToPath(new URL("./permission-test-support.mts", import.meta.url))),
    { env: {}, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({
    denied: ["network", "dns", "read", "write", "child", "revoked-read"],
    environment: [],
    node: "26.15.1",
    permission: true,
  });
});
