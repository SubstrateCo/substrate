import { recordTypes, type EntityType } from "../records/registry.ts";
import { workspaceInput } from "../workspace.ts";
import { z } from "zod";

export const optionalAppIds = ["tasks", "calendar", "tables"] as const;
export type OptionalAppId = (typeof optionalAppIds)[number];
export const isOptionalApp = (id: string): id is OptionalAppId =>
  optionalAppIds.some((app) => app === id);
/** Always on in every workspace. Optional apps build on them; none of them needs an optional app. */
export const coreAppIds = ["messages", "contacts", "agents", "files", "interfaces"] as const;
export const appIds = [...coreAppIds, ...optionalAppIds] as const;
export type AppId = (typeof appIds)[number];

export interface AppSettings {
  organizationId: string;
  enabledApps: AppId[];
}

export function appEnabled(enabledApps: readonly AppId[], app: AppId): boolean {
  return coreAppIds.some((core) => core === app) || enabledApps.includes(app);
}

export function requiredAppsForEntityType(type: string): readonly OptionalAppId[] {
  // SAFETY: The own-property check proves that type is one of the map's keys.
  return Object.hasOwn(recordTypes, type) ? recordTypes[type as EntityType].apps : [];
}

export const updateApps = workspaceInput.extend({
  enabledApps: z
    .array(z.enum(appIds))
    .max(appIds.length)
    // Older installed clients only submit the original four core apps.
    .transform((apps): AppId[] => (apps.includes("interfaces") ? apps : [...apps, "interfaces"]))
    .refine(
      (apps) => new Set(apps).size === apps.length && coreAppIds.every((app) => apps.includes(app)),
      "Core apps must stay enabled and apps must be unique.",
    ),
});
