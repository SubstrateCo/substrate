import { interfaceRuntimeLimits } from "./bootstrap.mts";
import { executeScript, runnerCommand } from "./process";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { fileURLToPath } from "node:url";

test("the runner accepts the exact UTF-8 byte limit and rejects one extra byte", async () => {
  const envelope = JSON.stringify({
    script: 'return {type:"Text",props:{text:data.rows[0]}};',
    data: { rows: ["é"] },
  });
  const remaining = interfaceRuntimeLimits.inputBytes - Buffer.byteLength(envelope);
  const input = envelope + " ".repeat(remaining);
  expect((await executeScript(input)).props.text).toBe("é");
  await rejects(executeScript(input + " "), { code: "invalid_input" });
});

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
