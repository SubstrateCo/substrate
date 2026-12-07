import { agentOptionalAppIds, type AgentOptionalAppId } from "@substrate/contracts/agents";

import { useId } from "react";

import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  SettingsCard,
  SettingsRows,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";

const appCopy: Record<AgentOptionalAppId, { label: string; description: string }> = {
  tasks: { label: "Tasks", description: "Create, update and assign tasks and projects." },
  crm: { label: "CRM", description: "Work with accounts, deals and pipeline stages." },
};

/**
 * The optional Substrate apps an agent or assistant uses, one switch each. Only apps that are on
 * in this workspace show; with none, nothing shows. It always keeps the core tools.
 */
export function AppToggles({
  description,
  disabledApps,
  pending,
  error,
  onChange,
}: {
  /** What an app gives this kind of agent; an internal agent also loads the app's skill. */
  description: string;
  disabledApps: readonly AgentOptionalAppId[];
  pending: boolean;
  error: Error | null;
  onChange: (disabledApps: AgentOptionalAppId[]) => void;
}) {
  const apps = useOrganizationApps();
  const id = useId();
  const available = agentOptionalAppIds.filter((app) => apps.enabled(app));
  if (!available.length) return null;
  return (
    <SettingsSection title="Substrate apps" description={description}>
      <SettingsCard>
        <SettingsRows>
          {available.map((app) => (
            <SettingsToggle
              key={app}
              label={appCopy[app].label}
              description={appCopy[app].description}
              id={`${id}-app-${app}`}
              checked={!disabledApps.includes(app)}
              disabled={pending}
              onCheckedChange={(enabled) =>
                onChange(
                  enabled
                    ? disabledApps.filter((disabled) => disabled !== app)
                    : [...disabledApps, app],
                )
              }
            />
          ))}
        </SettingsRows>
        <FormMessage error={error} errorDescription="We couldn't save that change. Try again." />
      </SettingsCard>
    </SettingsSection>
  );
}
