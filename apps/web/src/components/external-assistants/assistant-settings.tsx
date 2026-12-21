import type {
  AgentAvatarCode,
  AgentOptionalAppId,
  UpdateAgentInput,
} from "@substrate/contracts/agents";
import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import type { LinkProps } from "@tanstack/react-router";

import { AssistantConnection } from "./assistant-connection";
import { AssistantDetailsForm } from "./assistant-details-form";
import { AvatarPicker } from "@/components/agents/settings/agent-appearance";
import { AgentSettingsLayout } from "@/components/agents/settings/agent-settings-layout";
import { AppToggles } from "@/components/agents/settings/app-toggles";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { SettingsSection } from "@/components/layout/settings";
import type { AgentSettingsPage } from "@/lib/agent-work/agent-sections";
import { connectionCopy } from "@/lib/external-assistants/connection-copy";
import { appLabel } from "@/lib/external-assistants/providers";
import { Blocks, Palette, Plug, SlidersHorizontal } from "lucide-react";

export type AssistantSettingsPage = Exclude<AgentSettingsPage, "mcps">;

const pages = [
  {
    key: "overview",
    label: "General",
    icon: SlidersHorizontal,
    description: "Its name, account label and instructions.",
  },
  {
    key: "appearance",
    label: "Appearance",
    icon: Palette,
    description: "How it looks in messages, lists and pickers.",
  },
  {
    key: "running",
    label: "Connection",
    icon: Plug,
    description: "How it connects and receives new messages.",
  },
  {
    key: "skills",
    label: "Apps",
    icon: Blocks,
    description: "Substrate apps and the tools it can use.",
  },
] as const;

/** A change that one settings card saves, with its own pending state and error. */
export type CardChange<T> = {
  pending: boolean;
  error: Error | null;
  save: (value: T) => void;
  reset: () => void;
};

/**
 * An external assistant's settings: how it connects, its details, its apps and
 * its look. It has no model, home desktop, routines, memory, skills or MCP connections; its
 * provider runs it.
 */
export function AssistantSettings({
  assistant,
  mcpUrl,
  enabled,
  details,
  avatar,
  apps,
  page,
  pageLink,
  removing,
  removeError,
  onKey,
  onDelete,
  onResetDelete,
}: {
  assistant: ExternalAssistantConfiguration;
  /** The assistant's own MCP URL. */
  mcpUrl: string;
  enabled: CardChange<boolean>;
  details: CardChange<UpdateAgentInput>;
  avatar: CardChange<AgentAvatarCode>;
  apps: CardChange<AgentOptionalAppId[]>;
  page: AssistantSettingsPage;
  pageLink: (page: AssistantSettingsPage) => LinkProps;
  removing: boolean;
  removeError: Error | null;
  /** Opens the key dialog from the launching button. */
  onKey: (launcher: HTMLElement) => void;
  onDelete: (onDone: () => void) => void;
  onResetDelete: () => void;
}) {
  const selected = pages.find((item) => item.key === page)!;
  const items = pages.map((item) => ({
    ...item,
    link: pageLink(item.key),
    current: item.key === page,
  }));
  const groups = [
    {
      label: "Agent",
      items: items.filter((item) => item.key !== "skills"),
    },
    {
      label: "Tools",
      items: items.filter((item) => item.key === "skills"),
    },
  ];
  return (
    <AgentSettingsLayout groups={groups} title={selected.label} description={selected.description}>
      {page === "running" && (
        <AssistantConnection
          assistant={assistant}
          mcpUrl={mcpUrl}
          enabled={enabled}
          onKey={onKey}
        />
      )}
      {page === "overview" && (
        <>
          <SettingsSection title="Details">
            <AssistantDetailsForm
              key={assistant.id}
              assistant={assistant}
              pending={details.pending}
              error={details.error}
              onSave={details.save}
              onResetError={details.reset}
            />
          </SettingsSection>
          <DangerZoneCard
            title="Delete assistant"
            actionLabel={`Delete ${assistant.name}`}
            description="This removes the assistant and its direct conversation. Its messages stay."
            confirmTitle={`Delete ${assistant.name}?`}
            confirmDescription={`This removes the assistant and its direct conversation. Its messages stay. ${connectionCopy[
              assistant.connection.kind
            ].deleteConsequence(appLabel(assistant.provider))} You can't undo this.`}
            pending={removing}
            error={removeError}
            errorDescription="We couldn't delete this assistant. Try again."
            onReset={onResetDelete}
            onConfirm={onDelete}
          />
        </>
      )}
      {page === "skills" && (
        <AppToggles
          description="Each app adds tools the assistant can use. It can always reply, message and search."
          disabledApps={assistant.disabledApps}
          pending={apps.pending}
          error={apps.error}
          onChange={(next) => {
            apps.reset();
            apps.save(next);
          }}
        />
      )}
      {page === "appearance" && (
        <AvatarPicker
          label="Assistant appearance"
          name={assistant.name}
          avatar={assistant.avatar}
          error={avatar.error}
          onChange={avatar.save}
        />
      )}
    </AgentSettingsLayout>
  );
}
