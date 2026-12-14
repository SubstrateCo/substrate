import { enabledStartupSkills } from "../../agent-tools/skills/registry.ts";
import type { AppId } from "../../apps/index.ts";
import { externalPolicy } from "./policy.ts";
import { adaptForExternal } from "./substitutions.ts";

export interface ExternalSkill {
  name: string;
  description: string;
  content: string;
}

export const externalRulesSkillName = "substrate-rules";

const rulesSkill: ExternalSkill = {
  name: externalRulesSkillName,
  description:
    "The full rules for how you work in Substrate: inbox items, replies, staying quiet, questions, retries and trust. Load it when you connect and when the guidance version changes.",
  content: externalPolicy,
};

/** The skills an external assistant can load: the rules, the core skills and the enabled apps' skills. */
export function externalSkills(enabledApps: readonly AppId[]): ExternalSkill[] {
  return [
    rulesSkill,
    ...enabledStartupSkills(enabledApps)
      .filter((skill) => skill.id !== "substrate-agents")
      .map((skill) => ({
        name: skill.name,
        description: adaptForExternal(skill.name, skill.description),
        content: adaptForExternal(skill.name, skill.content),
      })),
  ];
}

export function externalSkill(
  name: string,
  enabledApps: readonly AppId[],
): ExternalSkill | undefined {
  return externalSkills(enabledApps).find((skill) => skill.name === name);
}

export function externalSkillNames(enabledApps: readonly AppId[]): string[] {
  return externalSkills(enabledApps).map((skill) => skill.name);
}
