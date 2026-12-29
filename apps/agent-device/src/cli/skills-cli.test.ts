import { configureSkillsCli, runSkillsCli } from "./skills-cli.ts";
import { expect, test } from "bun:test";

test("the packaged skills CLI receives the public update arguments instead of device subcommands", async () => {
  const original = process.argv;
  let received: string[] = [];
  configureSkillsCli(async () => {
    received = process.argv.slice(2);
  });
  try {
    process.argv = [process.execPath, "__skills-cli", "update", "--project", "--yes"];
    await runSkillsCli(1);
    expect(received).toEqual(["update", "--project", "--yes"]);
  } finally {
    process.argv = original;
  }
});
