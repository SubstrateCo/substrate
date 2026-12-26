import { confineRunnerProcess } from "./bootstrap.mts";
import { spawnSync } from "node:child_process";
import { lookup } from "node:dns";
import { readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";

confineRunnerProcess();

const denied: string[] = [];
try {
  await new Promise((resolve, reject) =>
    connect({ host: "127.0.0.1", port: 9 }).once("connect", resolve).once("error", reject),
  );
} catch (error) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "ERR_ACCESS_DENIED")
    throw error;
  denied.push("network");
}
try {
  await new Promise((resolve, reject) =>
    lookup("example.com", (error, address) => (error ? reject(error) : resolve(address))),
  );
} catch (error) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "ERR_ACCESS_DENIED")
    throw error;
  denied.push("dns");
}
for (const [name, operation] of [
  ["read", () => readFileSync(new URL("../../../../../../.env", import.meta.url))],
  ["write", () => writeFileSync(new URL("./forbidden", import.meta.url), "x")],
  ["child", () => spawnSync(process.execPath, ["--version"])],
] as const) {
  try {
    operation();
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ERR_ACCESS_DENIED")
      denied.push(name);
    else throw error;
  }
}
process.permission.drop("fs.read");
try {
  readFileSync(new URL(import.meta.url));
} catch (error) {
  if (!(error instanceof Error) || !("code" in error) || error.code !== "ERR_ACCESS_DENIED")
    throw error;
  denied.push("revoked-read");
}
process.stdout.write(
  JSON.stringify({
    denied,
    environment: Object.keys(process.env),
    node: process.versions.node,
    permission: !!process.permission,
  }),
);
