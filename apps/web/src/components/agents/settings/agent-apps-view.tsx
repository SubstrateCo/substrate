import type { AgentOptionalAppId } from "@substrate/contracts/agents";

import { useId } from "react";

import { FormMessage } from "@/components/feedback/form-message";
import { GroupTitle, SettingsToggle } from "@/components/layout/settings-section";

const appCopy: Record<AgentOptionalAppId, { label: string; description: string }> = {
  tasks: { label: "Tasks", description: "Create, update and assign tasks and projects." },
  crm: { label: "CRM", description: "Work with accounts, deals and pipeline stages." },
};

export function AgentAppsView({
  apps,
  saving,
  error,
  onChange,
}: {
  apps: readonly { app: AgentOptionalAppId; enabled: boolean }[];
  saving: boolean;
  error?: Error | null;
  onChange: (app: AgentOptionalAppId, enabled: boolean) => void;
}) {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3">
      <GroupTitle
        id={`${id}-title`}
        title="Substrate apps"
        description="Each app adds its skill and tools. It can always reply, message, search and start helpers."
      />
      <div className="grid min-w-0 divide-y border-y">
        {apps.map(({ app, enabled }) => (
          <SettingsToggle
            key={app}
            label={appCopy[app].label}
            description={appCopy[app].description}
            id={`agent-app-${app}`}
            checked={enabled}
            disabled={saving}
            onCheckedChange={(next) => onChange(app, next)}
          />
        ))}
      </div>
      <FormMessage error={error} errorDescription="We couldn’t save that change. Try again." />
    </section>
  );
}
