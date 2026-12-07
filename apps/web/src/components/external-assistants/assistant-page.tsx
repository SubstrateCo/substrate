import {
  externalMcpUrl,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";

import { AssistantSettings, AssistantSettingsLoading, type CardChange } from "./assistant-settings";
import { ExternalKeyDialog } from "./key-dialog";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { PaneState } from "@/components/feedback/states/pane-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { externalAssistantsQueryOptions } from "@/queries/external-assistants/catalog";
import {
  useExternalAssistantMutations,
  useIssueExternalKey,
  useUpdateExternalAssistant,
} from "@/queries/external-assistants/mutations";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { Unlink } from "lucide-react";
import { toast } from "sonner";

type Update = ReturnType<typeof useUpdateExternalAssistant>;

/** One settings card's change, sent through its own update. */
function cardChange<T>(
  update: Update,
  toInput: (value: T) => Parameters<Update["mutate"]>[0],
): CardChange<T> {
  return {
    pending: update.isPending,
    error: update.error,
    save: (value) => update.mutate(toInput(value)),
    reset: () => update.reset(),
  };
}

/** The assistant named in the URL, with its loading, failed and missing states. */
export function AssistantPage({
  assistantId,
  onDeleted,
  onOpenConversation,
}: {
  assistantId: string;
  onDeleted: () => void;
  onOpenConversation: (conversationId: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const catalog = useQuery(externalAssistantsQueryOptions(userId, organizationId));
  const state = resourceState(catalog);
  const { remove } = useExternalAssistantMutations(userId, organizationId);
  const enabled = useUpdateExternalAssistant(userId, organizationId);
  const details = useUpdateExternalAssistant(userId, organizationId);
  const avatar = useUpdateExternalAssistant(userId, organizationId);
  const apps = useUpdateExternalAssistant(userId, organizationId);
  const issueKey = useIssueExternalKey(userId, organizationId);
  const direct = useDirectMessage(organizationId);
  const keying = useStateDialog<ExternalAssistantConfiguration>();
  const assistant = state.data?.assistants.find((item) => item.id === assistantId);
  const serverUrl = state.data?.serverUrl;

  if (!assistant || serverUrl === undefined) {
    if (state.status === "loading") return <AssistantSettingsLoading />;
    if (state.status === "error" && state.error)
      return (
        <PaneState
          label="Couldn't load assistant"
          error={state.error}
          onRetry={() => void catalog.refetch()}
        />
      );
    return (
      <ContentNotice
        icon={Unlink}
        title="Assistant unavailable"
        description="This assistant may have been deleted."
      />
    );
  }
  const id = assistant.id;
  return (
    <>
      <AssistantSettings
        key={id}
        assistant={assistant}
        mcpUrl={externalMcpUrl(serverUrl, id)}
        enabled={cardChange(enabled, (value: boolean) => ({ id, enabled: value }))}
        details={cardChange(details, (input) => input)}
        avatar={cardChange(avatar, (value: string) => ({ id, avatar: value }))}
        apps={cardChange(apps, (disabledApps: (typeof assistant)["disabledApps"]) => ({
          id,
          disabledApps,
        }))}
        opening={direct.isPending}
        removing={remove.isPending}
        removeError={remove.error}
        onKey={(launcher) => keying.open(assistant, launcher)}
        onOpenConversation={() =>
          direct.mutate(
            { agentIds: [id] },
            {
              onSuccess: (conversation) => onOpenConversation(conversation.id),
              onError: () => toast.error("Couldn't open the conversation. Try again."),
            },
          )
        }
        onDelete={(onDone) =>
          // The patched list drops the assistant and this view first, so mutate's own
          // callbacks would not run.
          void remove
            .mutateAsync(id)
            .then(() => {
              toast.success("Assistant deleted.");
              onDone();
              onDeleted();
            })
            .catch(() => {})
        }
        onResetDelete={() => remove.reset()}
      />
      {keying.value && (
        <ExternalKeyDialog
          assistantId={keying.value.id}
          name={keying.value.name}
          replace={!!keying.value.connection.keyPrefix}
          onIssue={issueKey}
          onClose={keying.close}
          onRestoreFocus={keying.restoreFocus}
        />
      )}
    </>
  );
}
