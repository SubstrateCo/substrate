import type { ModelTarget } from "./runner.ts";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const targets: ModelTarget[] = [
  { label: "opus", harness: "claude", model: "opus" },
  { label: "sonnet", harness: "claude", model: "sonnet" },
  { label: "sol", harness: "opencode", model: "openai/gpt-6.1-sol" },
  { label: "terra", harness: "opencode", model: "openai/gpt-6.1-terra" },
  { label: "codex-sol", harness: "codex", model: "gpt-6.1-sol" },
  { label: "codex-terra", harness: "codex", model: "gpt-6.1-terra" },
];

export function pickTargets(names: string, harness?: string) {
  if (harness && !targets.some((target) => target.harness === harness))
    throw new Error(`Unknown harness ${harness}. Known: claude, opencode, codex.`);
  const known = targets.map((target) => target.label).join(", ");
  return names.split(",").map((name) => {
    const label = name.trim();
    const target = targets.find(
      (entry) =>
        entry.label ===
        (harness === "codex" && !label.startsWith("codex-") ? `codex-${label}` : label),
    );
    if (!target && targets.some((entry) => entry.label === label))
      throw new Error(`Model ${label} is not available with harness ${harness}.`);
    if (!target) throw new Error(`Unknown model ${name}. Known: ${known}.`);
    if (harness && target.harness !== harness)
      throw new Error(`Model ${label} uses harness ${target.harness}, not ${harness}.`);
    return target;
  });
}

/**
 * The folder for a run's agent accounts. Agent folders live outside the repository, as on a
 * desktop: harnesses read instruction files from parent folders. An empty config home keeps the
 * developer's own global agent rules out.
 */
export async function accountsDirectory(label: string) {
  const accounts = join(tmpdir(), "substrate-evals", `${label}-${Date.now()}`);
  const configHome = join(accounts, "_config");
  await mkdir(configHome, { recursive: true });
  process.env.XDG_CONFIG_HOME = configHome;
  // A harness started from another agent session must not inherit that session.
  for (const name of Object.keys(process.env))
    if (/^(OPENCODE|CLAUDE_AGENT_SDK|CLAUDECODE|CLAUDE_CODE)/.test(name)) delete process.env[name];
  return accounts;
}
