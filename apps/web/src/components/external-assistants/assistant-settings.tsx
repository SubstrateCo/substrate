import type {
  AgentAvatarCode,
  AgentOptionalAppId,
  UpdateAgentInput,
} from "@substrate/contracts/agents";
import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import type { ReactNode } from "react";

import { AssistantConnection, offReason } from "./assistant-connection";
import { AssistantDetailsForm } from "./assistant-details-form";
import { AssistantStatusTag } from "./assistant-status";
import { WithReason } from "./with-reason";
import { Subscriptions } from "@/components/agent-work/subscriptions/subscriptions";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
import { AvatarPicker } from "@/components/agents/settings/agent-appearance";
import { AppToggles } from "@/components/agents/settings/app-toggles";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { DangerZoneCard } from "@/components/feedback/dialogs/danger-zone-card";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { SettingsContent } from "@/components/layout/settings-page";
import { SettingsSection } from "@/components/layout/settings-section";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { connectionCopy } from "@/lib/external-assistants/connection-copy";
import { appLabel } from "@/lib/external-assistants/providers";
import { assistantActor, assistantSource } from "@/lib/external-assistants/status";
import { MessageCircle } from "lucide-react";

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
          icon={
            <span className="block size-8">
              <Skeleton />
            </span>
          }
          title={
            <span className="block h-4 w-40">
              <Skeleton />
            </span>
          }
        />
      }
    >
      <div role="status" aria-label="Loading assistant" className="grid min-w-0 gap-6">
        <div aria-hidden="true" className="grid min-w-0 gap-4">
          <div className="h-5 w-32">
            <Skeleton />
          </div>
          <div className="h-48">
            <Skeleton />
          </div>
          <div className="h-40">
            <Skeleton />
          </div>
        </div>
      </div>
    </AssistantFrame>
  );
}

/**
 * An external assistant's settings: how it connects, its details, its apps, its subscriptions and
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
  opening,
  removing,
  removeError,
  onKey,
  onOpenConversation,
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
  const off = !assistant.enabled;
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
            <WithReason reason={off ? offReason : undefined}>
              <PendingButton
                type="button"
                variant="outline"
                size="sm"
                pending={opening}
                disabled={off}
                onClick={onOpenConversation}
              >
                <MessageCircle aria-hidden="true" />
                Open conversation
              </PendingButton>
            </WithReason>
          }
        />
      }
    >
      <AssistantConnection assistant={assistant} mcpUrl={mcpUrl} enabled={enabled} onKey={onKey} />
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
      {/* The agents' own subscription settings: its events reach its inbox, so it runs no setup turn. */}
      <Subscriptions
        agentId={assistant.id}
        name={assistant.name}
        title="Subscriptions"
        kind="external"
      />
      {/* Secondary for an assistant, so it comes last before the danger zone. */}
      <SettingsSection title="Appearance">
        <AvatarPicker
          label="Assistant appearance"
          name={assistant.name}
          avatar={assistant.avatar}
          error={avatar.error}
          onChange={avatar.save}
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
    </AssistantFrame>
  );
}
