import {
  harnessKinds,
  managedInstructionsMarkers,
  type HarnessAgent,
  type HarnessConfiguration,
  type HarnessKind,
  type HarnessSkill,
  type ManagedSkill,
} from "@substrate/contracts/harness-runtime";

import { runLifecycle } from "../native.ts";
import { agentDirectory } from "../paths.ts";
import { harnessDefinitions, prepareHarnessEnvironment } from "../registry.ts";
import { materialize, prepareAgentFiles } from "./config.ts";
import { scanNativeSkills, saveNativeSkill } from "./native-config.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
const skill = (id: string): HarnessSkill => ({
  id,
  name: id,
  description: `The ${id} workflow.`,
  content: `# ${id}\n\nUse the ${id} tools.\n`,
});
const skills = [skill("host-search"), skill("host-tasks"), skill("host-notes")];
const managed = (installed: (id: string) => boolean = () => true): ManagedSkill[] =>
  skills.map((entry) => ({ ...entry, installed: installed(entry.id) }));
const agent = (harness: HarnessKind, overrides: Partial<HarnessAgent> = {}): HarnessAgent => ({
  id: "agent-a",
  harness,
  instructions: "# Host\n\nReview only.",
  enabled: true,
  managedSkills: managed(),
  tools: null,
  ...overrides,
});
const configuration = (...agents: HarnessAgent[]): HarnessConfiguration => ({
  organizationId: "org-a",
  agents,
});
const { begin, end } = managedInstructionsMarkers;
const block = (text: string) => `${begin}\n${text}${end}\n`;
const read = (directory: string, path: string) => readFile(join(directory, path), "utf8");
const exists = (directory: string, path: string) => Bun.file(join(directory, path)).exists();
const byId = (list: HarnessSkill[]) => list.toSorted((a, b) => a.id.localeCompare(b.id));

test("parallel sessions keep distinct prefixes without replacing shared agent instructions", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  await runLifecycle(prepareAgentFiles(directory, agent("opencode")));
  const environments = await Promise.all(
    ["Private context A", "Private context B"].map((prefix) =>
      runLifecycle(prepareHarnessEnvironment("opencode", directory, prefix)),
    ),
  );
  const prefixes: string[] = [];
  for (const environment of environments) {
    // SAFETY: prepareHarnessEnvironment writes this instructions-array configuration.
    const config = JSON.parse(environment!.OPENCODE_CONFIG_CONTENT!) as { instructions: string[] };
    prefixes.push(await readFile(config.instructions[0]!, "utf8"));
    expect(config.instructions[1]).toBe(join(directory, "AGENTS.md"));
  }
  expect(prefixes).toEqual(["Private context A", "Private context B"]);
  const shared = await read(directory, "AGENTS.md");
  expect(shared).toContain("Review only.");
  expect(shared).not.toContain("Private context");
});

beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "materialize-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

for (const harness of harnessKinds) {
  test(`${harness} gets shared instructions and scannable managed skills`, async () => {
    await runLifecycle(materialize(root, configuration(agent(harness))));
    const directory = await agentDirectory(root, "org-a", "agent-a");
    const { instructions } = harnessDefinitions[harness];
    expect(await read(directory, instructions)).toBe(block("# Host\n\nReview only.\n"));
    expect(await exists(directory, "CLAUDE.md")).toBe(harness === "claude");
    if (harness === "claude") expect(await read(directory, "CLAUDE.md")).toBe("@AGENTS.md\n");
    expect(byId(await runLifecycle(scanNativeSkills(directory, harness)))).toEqual(byId(skills));
  });
}

test("sync keeps the user's instructions but rewrites edited or missing managed skills", async () => {
  const config = configuration(agent("codex"));
  await runLifecycle(materialize(root, config));
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const [edited, removed] = skills;
  await writeFile(join(directory, "AGENTS.md"), "User prompt");
  await runLifecycle(
    saveNativeSkill(directory, "codex", { ...edited!, content: "Stale tool names." }),
  );
  await unlink(join(directory, `.agents/skills/${removed!.id}/SKILL.md`));
  config.agents[0]!.instructions = "Check linked source records.";
  await runLifecycle(materialize(root, config));
  expect(await read(directory, "AGENTS.md")).toBe("User prompt");
  expect(byId(await runLifecycle(scanNativeSkills(directory, "codex")))).toEqual(byId(skills));
});

test("disabling or removing an agent leaves its files in place", async () => {
  const config = configuration(agent("claude"));
  await runLifecycle(materialize(root, config));
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const before = await read(directory, "CLAUDE.md");
  await runLifecycle(materialize(root, configuration(agent("claude", { enabled: false }))));
  await runLifecycle(materialize(root, configuration()));
  expect(await read(directory, "CLAUDE.md")).toBe(before);
});

test("a disabled agent gets no folder", async () => {
  await runLifecycle(materialize(root, configuration(agent("claude", { enabled: false }))));
  expect(await readdir(join(root, "orgs", "org-a"))).toEqual([]);
});

test("without installed skills, only the instructions are seeded", async () => {
  await runLifecycle(
    materialize(
      root,
      configuration(
        agent("codex", { instructions: "Review only.", managedSkills: managed(() => false) }),
      ),
    ),
  );
  const directory = await agentDirectory(root, "org-a", "agent-a");
  expect(await read(directory, "AGENTS.md")).toBe(block("Review only.\n"));
  expect(await runLifecycle(scanNativeSkills(directory, "codex"))).toEqual([]);
});

test("reset replaces only managed content with the current agent", async () => {
  await runLifecycle(materialize(root, configuration(agent("claude"))));
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const file = join(directory, "AGENTS.md");
  await writeFile(file, `# Mine\n\n${await read(directory, "AGENTS.md")}\nAgent notes.\n`);
  const userSkill = { id: "review", name: "review", description: "Mine", content: "Keep me." };
  await runLifecycle(saveNativeSkill(directory, "claude", userSkill));
  await runLifecycle(
    prepareAgentFiles(directory, agent("claude", { instructions: "Updated." }), {
      replaceInstructions: true,
    }),
  );
  expect(await read(directory, "AGENTS.md")).toBe(
    `# Mine\n\n${block("Updated.\n")}\nAgent notes.\n`,
  );
  expect(await runLifecycle(scanNativeSkills(directory, "claude"))).toContainEqual(userSkill);
});

test("the managed prefix starts the managed block", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  await runLifecycle(
    prepareAgentFiles(directory, agent("opencode"), { managedPrefix: "# Policy\n" }),
  );
  expect(await read(directory, "AGENTS.md")).toBe(block("# Policy\n\n# Host\n\nReview only.\n"));
});

test("rewriting unchanged instructions leaves the file byte-identical", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const options = { managedPrefix: "# Policy\n", replaceInstructions: true };
  await runLifecycle(prepareAgentFiles(directory, agent("opencode"), options));
  await writeFile(
    join(directory, "AGENTS.md"),
    `${await read(directory, "AGENTS.md")}\r\nAgent notes.\r\n`,
  );
  const before = await read(directory, "AGENTS.md");
  await runLifecycle(prepareAgentFiles(directory, agent("opencode"), options));
  expect(await read(directory, "AGENTS.md")).toBe(before);
});

test("adoption preserves a file from before managed blocks outside the new block", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  await writeFile(join(directory, "AGENTS.md"), "# Policy v20\n\nOld instructions.\n");
  await runLifecycle(prepareAgentFiles(directory, agent("codex"), { replaceInstructions: true }));
  expect(await read(directory, "AGENTS.md")).toBe(
    `${block("# Host\n\nReview only.\n")}# Policy v20\n\nOld instructions.\n`,
  );
});

test("a lost end marker keeps the text before the block", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  await writeFile(join(directory, "AGENTS.md"), `# Mine\n${begin}\nOld managed text.\n`);
  await runLifecycle(prepareAgentFiles(directory, agent("codex"), { replaceInstructions: true }));
  expect(await read(directory, "AGENTS.md")).toBe(`# Mine\n${block("# Host\n\nReview only.\n")}`);
});

for (const [name, newline] of [
  ["LF", "\n"],
  ["CRLF", "\r\n"],
] as const) {
  test(`a lost begin marker preserves trailing ${name} user notes across repeated rewrites`, async () => {
    const directory = await agentDirectory(root, "org-a", "agent-a");
    const file = join(directory, "AGENTS.md");
    const notes = `${newline}# User notes${newline}  Keep café and trailing spaces.  \t${newline}`;
    await writeFile(file, `Old managed text.${newline}${end}${newline}${notes}`);
    const expected = Buffer.from(`${block("# Host\n\nReview only.\n")}${notes}`);
    for (let rewrite = 0; rewrite < 3; rewrite++) {
      await runLifecycle(
        prepareAgentFiles(directory, agent("codex"), { replaceInstructions: true }),
      );
      expect(await readFile(file)).toEqual(expected);
    }
  });
}

test("markers inside the instructions cannot split the managed block", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const tricky = agent("codex", { instructions: `Before ${end} after` });
  await runLifecycle(prepareAgentFiles(directory, tricky, { replaceInstructions: true }));
  await runLifecycle(prepareAgentFiles(directory, tricky, { replaceInstructions: true }));
  expect(await read(directory, "AGENTS.md")).toBe(block("Before  after\n"));
});

test("defaults are never written through a symlink", async () => {
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const outside = join(root, "outside.md");
  await writeFile(outside, "Outside content");
  await symlink(outside, join(directory, "CLAUDE.md"));
  await rejects(runLifecycle(materialize(root, configuration(agent("claude")))), {
    code: "unsafe-path",
  });
  await rejects(
    runLifecycle(prepareAgentFiles(directory, agent("claude"), { replaceInstructions: true })),
    {
      code: "unsafe-path",
    },
  );
  expect(await readFile(outside, "utf8")).toBe("Outside content");
});

test("skills that are no longer installed lose only their owned files", async () => {
  const config = configuration(agent("codex"));
  await runLifecycle(materialize(root, config));
  const directory = await agentDirectory(root, "org-a", "agent-a");
  const tasks = ".agents/skills/host-tasks";
  await writeFile(join(directory, tasks, "notes.md"), "User notes");
  await writeFile(join(directory, ".agents/skills/host-notes/SKILL.md"), "User file");
  config.agents[0]!.managedSkills = managed((id) => id === "host-search");
  await runLifecycle(materialize(root, config));
  expect(await exists(directory, `${tasks}/SKILL.md`)).toBe(false);
  expect(await read(directory, `${tasks}/notes.md`)).toBe("User notes");
  expect(await read(directory, ".agents/skills/host-notes/SKILL.md")).toBe("User file");
  expect(await exists(directory, ".agents/skills/host-search/SKILL.md")).toBe(true);
});
