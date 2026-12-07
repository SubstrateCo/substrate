import type { AgentAvatarCode, AgentOptionalAppId } from "@substrate/contracts/agents";
import type {
  ExternalAssistantConfiguration,
  UpdateExternalAssistantInput,
} from "@substrate/contracts/external-assistants";

import { useId, type ReactNode } from "react";

import { AssistantDetailsForm } from "./assistant-details-form";
import { AssistantStatusTag } from "./assistant-status";
import { ConnectionSteps } from "./connection-steps";
import { SetupPromptButton } from "./setup-prompt-button";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { AvatarPicker } from "@/components/agents/settings/agent-appearance";
import { AppToggles } from "@/components/agents/settings/app-toggles";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { SettingsContent } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { connectionSteps } from "@/lib/external-assistants/connection-steps";
import { assistantActor, assistantSource } from "@/lib/external-assistants/status";
import { formatRelativeTime } from "@/lib/format/date";
import { KeyRound, MessageCircle } from "lucide-react";

function keyDescription({ keyPrefix, keyCreatedAt }: ExternalAssistantConfiguration["connection"]) {
  if (!keyPrefix)
    return "No key yet. Create one, then paste it into the assistant's connector form.";
  const created = keyCreatedAt ? `, created ${formatRelativeTime(keyCreatedAt)}` : "";
  return `Key ${keyPrefix}…${created}.`;
}

/** A change that one settings card saves, with its own pending state and error. */
export type CardChange<T> = {
  pending: boolean;
  error: Error | null;
  save: (value: T) => void;
  reset: () => void;
};

function AssistantFrame({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <section
      aria-label="External assistant"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface"
    >
      {header}
      <PageBody width="reading">
        <SettingsContent>{children}</SettingsContent>
      </PageBody>
    </section>
  );
}

export function AssistantSettingsLoading() {
  return (
    <AssistantFrame
      header={
        <PageHeader
          variant="pane"
          leading={<MobileBackButton label="Back to agents" />}
          icon={<Skeleton className="size-8" />}
          title={<Skeleton className="h-4 w-40" />}
        />
      }
    >
      <div role="status" aria-label="Loading assistant" className="grid min-w-0 gap-6">
        <div aria-hidden="true" className="grid min-w-0 gap-4">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    </AssistantFrame>
  );
}

/**
 * An external assistant's settings: how it connects, its details, its look and its apps. It has
 * no model, home desktop, routines, memory, skills or MCP connections; its provider runs it.
 */
export function AssistantSettings({
  assistant,
  enabled,
  details,
  avatar,
  apps,
  opening,
  removing,
  removeError,
  onKey,
  onOpenConversation,
  onDelete,
  onResetDelete,
}: {
  assistant: ExternalAssistantConfiguration;
  enabled: CardChange<boolean>;
  details: CardChange<UpdateExternalAssistantInput>;
  avatar: CardChange<AgentAvatarCode>;
  apps: CardChange<AgentOptionalAppId[]>;
  /** The direct conversation is opening. */
  opening: boolean;
  removing: boolean;
  removeError: Error | null;
  /** Opens the key dialog from the launching button. */
  onKey: (launcher: HTMLElement) => void;
  onOpenConversation: () => void;
  onDelete: (onDone: () => void) => void;
  onResetDelete: () => void;
}) {
  const id = useId();
  const { connection } = assistant;
  return (
    <AssistantFrame
      header={
        <PageHeader
          variant="pane"
          leading={<MobileBackButton label="Back to agents" />}
          className="max-md:h-auto max-md:flex-wrap"
          icon={<ActorAvatar actor={assistantActor(assistant)} size="md" />}
          title={
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{assistant.name}</span>
                <ProviderMark provider={assistant.provider} size="md" />
              </span>
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <span className="truncate">{assistantSource(assistant)}</span>
                <AssistantStatusTag assistant={assistant} />
              </span>
            </span>
          }
          actions={
            <PendingButton
              type="button"
              variant="outline"
              size="sm"
              pending={opening}
              onClick={onOpenConversation}
            >
              <MessageCircle aria-hidden="true" />
              Open conversation
            </PendingButton>
          }
        />
      }
    >
      <SettingsSection title="Connection">
        <SettingsCard>
          <div className="min-w-0 divide-y">
            <SettingsToggle
              id={`${id}-enabled`}
              label="On"
              description="When off, the assistant cannot read or post here."
              checked={enabled.pending ? !assistant.enabled : assistant.enabled}
              disabled={enabled.pending}
              onCheckedChange={(next) => {
                enabled.reset();
                enabled.save(next);
              }}
            />
            <SettingsRow
              label="Key"
              description={keyDescription(connection)}
              control={
                <Button
                  type="button"
                  variant="outline"
                  onClick={(event) => onKey(event.currentTarget)}
                >
                  <KeyRound aria-hidden="true" />
                  {connection.keyPrefix ? "Replace key" : "Create key"}
                </Button>
              }
            />
            <SettingsRow
              label="Setup prompt"
              description="Paste it into your assistant's chat. It has no key."
              control={<SetupPromptButton provider={assistant.provider} />}
            />
          </div>
          <FormMessage
            error={enabled.error}
            errorDescription="We couldn't save that change. Try again."
          />
        </SettingsCard>
        <SettingsCard title="Setup progress">
          <ConnectionSteps steps={connectionSteps(assistant)} />
        </SettingsCard>
      </SettingsSection>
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
      <SettingsSection
        title="Appearance"
        description="How it looks in messages, lists and pickers."
      >
        <AvatarPicker
          label="Assistant appearance"
          name={assistant.name}
          avatar={assistant.avatar}
          error={avatar.error}
          onChange={avatar.save}
        />
      </SettingsSection>
      <AppToggles
        disabledApps={assistant.disabledApps}
        pending={apps.pending}
        error={apps.error}
        onChange={(next) => {
          apps.reset();
          apps.save(next);
        }}
      />
      <DangerZoneCard
        title="Delete assistant"
        actionLabel={`Delete ${assistant.name}`}
        description="This removes the assistant and its direct conversation. Its messages stay."
        confirmTitle={`Delete ${assistant.name}?`}
        confirmDescription="This removes the assistant and its direct conversation. Its messages stay. Its key stops working at once. You can't undo this."
        pending={removing}
        error={removeError}
        errorDescription="We couldn't delete this assistant. Try again."
        onReset={onResetDelete}
        onConfirm={onDelete}
      />
    </AssistantFrame>
  );
}
