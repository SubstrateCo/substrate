import { appEnabled, type AppId } from "../../apps/index.ts";
import { agentsSkill } from "./agents.ts";
import { calendarGuide } from "./calendar.ts";
import { contactsSkill } from "./contacts.ts";
import { filesGuide } from "./files.ts";
import type { AppGuide } from "./guide.ts";
import { inboxZeroSkill } from "./inbox-zero.ts";
import { interfacesGuide } from "./interfaces.ts";
import { messagingSkill } from "./messaging.ts";
import { recordsSkill } from "./records.ts";
import { searchSkill } from "./search.ts";
import { tablesGuide } from "./tables.ts";
import { tasksGuide } from "./tasks.ts";

/**
 * One guide for each optional app that agents can use. A new app adds its guide here; nothing
 * else in the agent's general instructions names an app.
 */
export const appGuides: readonly AppGuide[] = [tasksGuide, tablesGuide, calendarGuide];

export const retiredStartupSkillIds = [
  "substrate-inbox",
  "substrate-crm",
  "substrate-tables",
] as const;

/** The guides of the apps that are enabled, in a fixed order. */
const coreAppGuides = [filesGuide, interfacesGuide];
export function enabledAppGuides(enabledApps: readonly AppId[]) {
  return [...coreAppGuides, ...appGuides.filter((guide) => appEnabled(enabledApps, guide.app))];
}

const coreSkills = [
  recordsSkill,
  searchSkill,
  messagingSkill,
  inboxZeroSkill,
  contactsSkill,
  ...coreAppGuides.map((guide) => guide.skill),
  agentsSkill,
];

/**
 * Domain skills that Substrate owns. They are rewritten on every sync so they match the
 * current MCP tools; local edits do not persist.
 */
export const startupSkills = [...coreSkills, ...appGuides.map((guide) => guide.skill)];
export const startupSkillIds = startupSkills.map((skill) => skill.id);

export function enabledStartupSkills(enabledApps: readonly AppId[]) {
  return [
    ...coreSkills,
    ...appGuides.flatMap((guide) => (appEnabled(enabledApps, guide.app) ? [guide.skill] : [])),
  ];
}
