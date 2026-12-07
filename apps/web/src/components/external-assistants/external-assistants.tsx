import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { useQuery } from "@tanstack/react-query";

import { useRef, useState, type ReactNode } from "react";

import { AddAssistantDialog } from "./add-assistant-dialog";
import { AssistantDetail } from "./assistant-detail";
import { AssistantList } from "./assistant-list";
import { ExternalKeyDialog } from "./key-dialog";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCopyText } from "@/hooks/use-copy-text";
import { externalMcpUrl, museSetupPrompt } from "@/lib/external-assistants/setup-prompt";
import { listPhase, resourceState } from "@/lib/resource-state";
import { externalAssistantsQueryOptions } from "@/queries/external-assistants/catalog";
import {
  useExternalAssistantMutations,
  useIssueExternalKey,
} from "@/queries/external-assistants/mutations";
import { ArrowLeft, Plus, Unlink } from "lucide-react";
import { toast } from "sonner";

/** Assistants hosted elsewhere that connect over MCP with a key. Apart from your own agents. */
export function ExternalAssistants() {
  const { userId, organizationId } = useWorkspaceScope();
  const catalog = useQuery(externalAssistantsQueryOptions(userId, organizationId));
  const state = resourceState(catalog);
  const { create, update, remove } = useExternalAssistantMutations(userId, organizationId);
  const issueKey = useIssueExternalKey(userId, organizationId);
  const copy = useCopyText();
  const region = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string>();
  const adding = useStateDialog<true>(region);
  const keying = useStateDialog<ExternalAssistantConfiguration>(region);
  const assistants = state.data?.assistants;
  const selected = assistants?.find((assistant) => assistant.id === selectedId);
  const retry = () => void catalog.refetch();
  const toggling = update.variables?.enabled !== undefined;

  let content: ReactNode;
  if (selectedId && selected)
    content = (
      <AssistantDetail
        key={selected.id}
        assistant={selected}
        saving={update.isPending}
        saveError={toggling ? null : update.error}
        toggleError={toggling ? update.error : null}
        removing={remove.isPending}
        removeError={remove.error}
        onSave={(input) => update.mutate(input)}
        onResetSave={() => update.reset()}
        onEnabledChange={(enabled) => {
          update.reset();
          update.mutate({ id: selected.id, enabled });
        }}
        onKey={() => keying.open(selected)}
        onCopySetupPrompt={
          selected.provider === "muse"
            ? () =>
                copy.mutate(museSetupPrompt({ mcpUrl: externalMcpUrl(window.location.origin) }), {
                  onSuccess: () => toast.success("Setup prompt copied."),
                  onError: () => toast.error("Couldn’t copy the setup prompt."),
                })
            : undefined
        }
        onDelete={(onDone) =>
          // The patched list drops the assistant and this view first, so mutate's own
          // callbacks would not run.
          void remove
            .mutateAsync(selected.id)
            .then(() => {
              toast.success("Assistant deleted.");
              onDone();
              setSelectedId(undefined);
            })
            .catch(() => {})
        }
        onResetDelete={() => remove.reset()}
      />
    );
  else if (selectedId && state.status !== "loading")
    content = (
      <ContentNotice
        icon={Unlink}
        title="Assistant unavailable"
        description="It may have been deleted."
      />
    );
  else
    content = (
      <ListBody
        phase={listPhase({
          items: assistants,
          loading: state.status === "loading",
          error: state.error,
        })}
        loading={<LoadingState label="Loading assistants" variant="list" />}
        error={
          <ErrorState
            variant="inline"
            title={
              state.status === "unavailable" ? "Assistants unavailable" : "Couldn’t load assistants"
            }
            onRetry={state.status === "unavailable" ? undefined : retry}
          />
        }
        empty={
          <ContentNotice
            title="No assistants yet"
            description="Add an assistant that runs on another service, such as Muse."
          />
        }
      >
        {(rows) => <AssistantList assistants={rows} onOpen={setSelectedId} />}
      </ListBody>
    );

  return (
    <PageBody width="reading">
      <div ref={region} tabIndex={-1} className="grid min-w-0 gap-6 outline-none">
        <PageHeader
          title={selected?.name ?? "External assistants"}
          description={
            selected
              ? undefined
              : "Assistants that run on other services and work in this workspace with your access."
          }
          leading={
            selectedId && (
              <Button variant="ghost" size="sm" onClick={() => setSelectedId(undefined)}>
                <ArrowLeft aria-hidden="true" /> External assistants
              </Button>
            )
          }
          actions={
            !selectedId && (
              <Button
                type="button"
                onClick={(event) => {
                  create.reset();
                  adding.open(true, event.currentTarget);
                }}
              >
                <Plus aria-hidden="true" />
                Add assistant
              </Button>
            )
          }
        />
        {content}
      </div>
      {adding.value && (
        <AddAssistantDialog
          pending={create.isPending}
          error={create.error}
          onClose={adding.close}
          onRestoreFocus={adding.restoreFocus}
          onCreate={(input) =>
            create.mutate(input, {
              onSuccess: (saved) => {
                toast.success("Assistant added.");
                adding.close();
                setSelectedId(saved.id);
              },
            })
          }
        />
      )}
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
    </PageBody>
  );
}
