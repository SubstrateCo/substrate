import { agentDirectory } from "../paths.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "agent-names-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("new folders use readable names and keep their assignment after names change", () =>
  fixture(async (root) => {
    const path = await agentDirectory(root, "org", "agent-a", "Acme--Research Assistant");
    expect(basename(path)).toBe("acme--research-assistant");
    await writeFile(join(path, "notes.txt"), "Keep this");
    expect(await agentDirectory(root, "org", "agent-a", "Renamed--Different Agent")).toBe(path);
    expect(await agentDirectory(root, "org", "agent-a")).toBe(path);
    expect(await readFile(join(path, "notes.txt"), "utf8")).toBe("Keep this");
  }));

test("existing ID folders stay untouched even when a readable name is supplied", () =>
  fixture(async (root) => {
    const old = join(root, "orgs", "org", "agent-a");
    await mkdir(old, { recursive: true });
    await writeFile(join(old, "notes.txt"), "Existing");
    expect(await agentDirectory(root, "org", "agent-a", "Acme--Research Assistant")).toBe(old);
    expect(await readdir(join(root, "orgs", "org"))).toEqual(["agent-a"]);
    expect(await readFile(join(old, "notes.txt"), "utf8")).toBe("Existing");
  }));

test("duplicate names and concurrent assignments do not share folders", () =>
  fixture(async (root) => {
    const [first, same, second] = await Promise.all([
      agentDirectory(root, "org", "agent-a", "Acme--Research"),
      agentDirectory(root, "org", "agent-a", "Acme--Research"),
      agentDirectory(root, "org", "agent-b", "ACME--Research"),
    ]);
    expect(first).toBe(same);
    expect(basename(first)).toBe("acme--research");
    expect(basename(second)).toBe("acme--research--agent-b");
  }));

test("folder labels cannot escape the organization or use reserved device names", () =>
  fixture(async (root) => {
    const path = await agentDirectory(root, "org", "agent-a", "../../Café / Sales: Team. ");
    expect(basename(path)).toBe("cafe-sales-team");
    expect(path).toBe(join(root, "orgs", "org", "_agents", "cafe-sales-team"));
    expect(basename(await agentDirectory(root, "org", "agent-b", "CON"))).toBe("agent-con");
    expect(basename(await agentDirectory(root, "org", "agent-c", "💬"))).toBe("agent");
  }));

test("a saved assignment cannot redirect to another folder tree", () =>
  fixture(async (root) => {
    await agentDirectory(root, "org", "agent-a", "Acme--Research");
    await writeFile(join(root, "orgs", "org", ".agent-agent-a.directory"), "../other");
    await rejects(agentDirectory(root, "org", "agent-a"), { code: "invalid-id" });
  }));

test("named folders reject symlinks just like ID folders", () =>
  fixture(async (root) => {
    const path = await agentDirectory(root, "org", "agent-a", "Acme--Research");
    await rm(path, { recursive: true });
    const other = join(root, "other");
    await mkdir(other);
    await symlink(other, path, process.platform === "win32" ? "junction" : "dir");
    await rejects(agentDirectory(root, "org", "agent-a"), { code: "unsafe-path" });
  }));

test("readable names cannot claim another agent's legacy ID namespace", () =>
  fixture(async (root) => {
    const first = await agentDirectory(root, "org", "agent-a", "agent-b");
    const second = await agentDirectory(root, "org", "agent-b");
    expect(first).not.toBe(second);
    expect(first).toBe(join(root, "orgs", "org", "_agents", "agent-b"));
    expect(second).toBe(join(root, "orgs", "org", "agent-b"));
  }));
