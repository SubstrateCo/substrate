import {
  externalMcpUrl,
  type ExternalAssistantConfiguration,
} from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { AssistantSettings, type CardChange } from "./assistant-settings";
import { AssistantWorkspacePage } from "./assistant-workspace-page";
import { ExternalKeyDialog } from "./key-dialog";
import type { AgentWorkspaceRoute } from "@/components/agent-work/app/agent-workspace-page";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { PaneState } from "@/components/feedback/states/pane-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { assistantLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";
import {
  useAgentAvatarMutation,
  useAgentMutations,
  useUpdateAgent,
} from "@/queries/agents/mutations";
import { useIssueExternalKey } from "@/queries/external-assistants/mutations";
import { Unlink } from "lucide-react";
import { toast } from "sonner";

type Update = ReturnType<typeof useUpdateAgent>;

/** One settings card's change, sent through its own update of the agent. */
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
  route,
}: {
  assistantId: string;
  onDeleted: () => void;
  route: AgentWorkspaceRoute;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/agents" });
  const targetLink = (target: Partial<AgentWorkspaceRoute>) =>
    assistantLink(organizationId, assistantId, target);
  const go = (
    target: Partial<Pick<AgentWorkspaceRoute, "view" | "settings" | "messageId" | "turnId">>,
  ) => void navigate(targetLink(target));
  // The agents' own list, hooks and removal: an assistant is an agent of kind external.
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const state = resourceState(catalog);
  const { remove } = useAgentMutations(userId);
  const enabled = useUpdateAgent(userId);
  const details = useUpdateAgent(userId);
  const avatar = useAgentAvatarMutation(userId);
  const apps = useUpdateAgent(userId);
  const issueKey = useIssueExternalKey(userId);
  const keying = useStateDialog<ExternalAssistantConfiguration>();
  const found = state.data?.agents.find((item) => item.id === assistantId);
  const assistant = found?.kind === "external" ? found : undefined;
  const serverUrl = state.data?.serverUrl;

  if (!assistant || serverUrl === undefined) {
    if (state.status === "loading") return <PaneState label="Loading assistant" />;
    if (state.status === "error")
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
      <AssistantWorkspacePage
        assistant={assistant}
        route={route}
        onViewChange={(view) => go(view === "settings" ? { settings: "overview" } : { view })}
        onMessage={(target) => go({ view: "messages", ...target })}
        onSettings={() => go({ settings: "running" })}
      >
        <AssistantSettings
          key={id}
          assistant={assistant}
          mcpUrl={externalMcpUrl(serverUrl, id)}
          enabled={cardChange(enabled, (value: boolean) => ({ id, enabled: value }))}
          details={cardChange(details, (input) => input)}
          avatar={{
            pending: avatar.isPending,
            error: avatar.error,
            save: (value) => avatar.mutate({ id, avatar: value }),
            reset: () => avatar.reset(),
          }}
          apps={cardChange(apps, (disabledApps: (typeof assistant)["disabledApps"]) => ({
            id,
            disabledApps,
          }))}
          page={route.settings === "mcps" ? "running" : (route.settings ?? "overview")}
          pageLink={(settings) => targetLink({ settings })}
          removing={remove.isPending}
          removeError={remove.error}
          onKey={(launcher) => keying.open(assistant, launcher)}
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
      </AssistantWorkspacePage>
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
