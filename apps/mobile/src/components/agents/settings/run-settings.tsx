import { agentAppCopy } from "@substrate/contracts/agent-work/presentation/agent-sections";
import { agentOptionalAppIds, agentTriggers } from "@substrate/contracts/agents";
import { savedAgentInput } from "@substrate/contracts/agents/presentation/saved-agent";
import { homeDeviceLabel, triggersInput } from "@substrate/contracts/agents/presentation/triggers";

import { ScrollView, View } from "react-native";

import { SettingsRow, SettingsSection } from "@/components/ui/settings-list";
import { Switch } from "@/components/ui/switch";
import type { AgentCatalog, AgentConfig } from "@/features/agents/api";
import { useAgentMutations } from "@/features/agents/mutations";
import { useMessagingApps } from "@/features/messaging/queries/use-reference-search";
import { MutationError } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";

type RunSettings = AgentCatalog["runSettings"][number];

/**
 * Whether the agent runs, where, and which of the owner's messages start its work. A phone cannot
 * be its home desktop, so choosing one and its working folder happen there.
 */
export function RunSettingsPage({
  scope,
  agent,
  settings,
}: {
  scope: QueryScope;
  agent: AgentConfig;
  settings?: RunSettings;
}) {
  const { save, triggers } = useAgentMutations(scope);
  const saving = triggers.isPending || save.isPending;
  const shownTriggers = (settings?.triggers ?? []).map((trigger) => ({
    ...trigger,
    enabled: triggers.isPending
      ? (triggers.variables.triggers.find((next) => next.kind === trigger.kind)?.enabled ??
        trigger.enabled)
      : trigger.enabled,
  }));
  const homeDevice = settings?.homeDevice ?? null;
  return (
    <ScrollView contentContainerClassName="gap-6 p-4 pb-12">
      <SettingsSection title="Agent">
        <SettingsRow
          label="Enabled"
          description="When it’s off, it starts no new work."
          trailing={
            <Switch
              accessibilityLabel="Enabled"
              checked={save.isPending ? save.variables.enabled : agent.enabled}
              disabled={saving}
              onCheckedChange={(enabled) => {
                triggers.reset();
                save.mutate(savedAgentInput(agent, { enabled }));
              }}
            />
          }
        />
        <SettingsRow label="Runs on" description={homeDeviceLabel(homeDevice)} />
      </SettingsSection>
      <SettingsSection
        title="Starts work when"
        description="Only your messages start its work. Other people’s messages give it context."
      >
        {shownTriggers.map((trigger) => (
          <SettingsRow
            key={trigger.kind}
            label={agentTriggers[trigger.kind].title}
            description={agentTriggers[trigger.kind].description}
            trailing={
              <Switch
                accessibilityLabel={agentTriggers[trigger.kind].title}
                checked={trigger.enabled}
                disabled={saving}
                onCheckedChange={(enabled) => {
                  save.reset();
                  triggers.mutate(
                    triggersInput(
                      agent.id,
                      (settings?.triggers ?? []).map((item) =>
                        item.kind === trigger.kind ? { ...item, enabled } : item,
                      ),
                    ),
                  );
                }}
              />
            }
          />
        ))}
      </SettingsSection>
      <MutationError error={triggers.error ?? save.error} />
      <SettingsSection
        title="Working folder"
        description="Where it reads and writes files on its desktop."
      >
        <SettingsRow
          label="Folder"
          description={
            homeDevice?.name
              ? `Open settings on ${homeDevice.name} to change it.`
              : "Open settings on the desktop it runs on to change it."
          }
        />
      </SettingsSection>
    </ScrollView>
  );
}

/** The optional Substrate apps the agent uses. It always keeps the core tools. */
export function AgentApps({ scope, agent }: { scope: QueryScope; agent: AgentConfig }) {
  const apps = useMessagingApps(scope.organizationId);
  const { save } = useAgentMutations(scope);
  const shown = save.isPending && save.variables.id === agent.id ? save.variables : agent;
  const disabledApps = shown.disabledApps ?? [];
  const available = agentOptionalAppIds.filter((app) => apps.enabled(app));
  if (!available.length) return null;
  return (
    <View className="gap-2">
      <SettingsSection
        title="Substrate apps"
        description="Each app adds its skill and tools. It can always reply, message and search."
      >
        {available.map((app) => (
          <SettingsRow
            key={app}
            label={agentAppCopy[app].label}
            description={agentAppCopy[app].description}
            trailing={
              <Switch
                accessibilityLabel={agentAppCopy[app].label}
                checked={!disabledApps.includes(app)}
                disabled={save.isPending}
                onCheckedChange={(enabled) => {
                  save.reset();
                  save.mutate(
                    savedAgentInput(agent, {
                      disabledApps: enabled
                        ? agent.disabledApps.filter((disabled) => disabled !== app)
                        : [...agent.disabledApps, app],
                    }),
                  );
                }}
              />
            }
          />
        ))}
      </SettingsSection>
      <MutationError error={save.variables?.id === agent.id ? save.error : null} />
    </View>
  );
}
