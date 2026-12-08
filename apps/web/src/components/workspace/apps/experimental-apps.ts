import type { AppId } from "@substrate/contracts/apps";

const experimentalApps: ReadonlySet<AppId> = new Set(["crm"]);

export function isExperimentalApp(app: AppId) {
  return experimentalApps.has(app);
}

export const experimentalAppsDescription = "Experimental apps may change or be removed entirely.";
