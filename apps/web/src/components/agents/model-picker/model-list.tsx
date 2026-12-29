import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { useMutation, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { PickerSignIn } from "../sign-in/harness-account";
import { ModelCatalogStatus } from "./harness-availability";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { modelCatalogState } from "@/lib/agents/harness/model-catalog-state";
import { customModelAllowed, withSavedModel } from "@/lib/agents/harness/model-choices";
import { pinCatalogs, type PinnedCatalogs } from "@/lib/agents/harness/pinned-catalogs";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { cn } from "cn";
import { Check, RefreshCw } from "lucide-react";

export const defaultModelLabel = "Default model";
export const sameModelLabel = "Same as the agent's model";

const selectionMark = (checked: boolean) => (
  <Check aria-hidden="true" className={cn("size-3.5", checked ? "text-primary" : "invisible")} />
);

/**
 * The models of one harness on this desktop, with its sign-in, setup and refresh notes. The open
 * list keeps the catalog it first showed; only "Refresh models" replaces it.
 */
// T3 Code's model rows, adapted to our native bridge and UI primitives.
// Source: pingdotgg/t3code/apps/web/src/components/chat (MIT, icons/LICENSE).
export function ModelList(props: {
  local: boolean;
  agentId?: string;
  harness: HarnessKind;
  model: string | undefined;
  memory?: boolean;
  inline?: boolean;
  label?: string;
  onSelect: (model: string | undefined) => void;
}) {
  const { harness, model, memory = false, inline = false } = props;
  const { userId, organizationId } = useWorkspaceScope();
  const [search, setSearch] = useState("");
  const query = search.trim();
  const desktop = props.local && !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, props.agentId),
    enabled: desktop,
  });
  const [pinnedState, setPinned] = useState<PinnedCatalogs>({});
  const pinned = pinCatalogs(pinnedState, [{ harness, catalog: catalog.data }], true);
  if (pinned !== pinnedState) setPinned(pinned);
  const shown = desktop ? (pinned[harness] ?? catalog.data) : undefined;
  const manual = useMutation({
    mutationFn: async () => {
      await catalog.refetch();
      setPinned({});
    },
  });
  const showError =
    !shown || (manual.submittedAt > 0 && catalog.errorUpdatedAt >= manual.submittedAt);
  const state = modelCatalogState({
    desktop,
    catalog: shown,
    loading: catalog.isLoading,
    error: showError ? catalog.error : null,
  });
  const { choices } = withSavedModel(shown?.models ?? [], model);
  const nativeDefault = choices.find((choice) => choice.isDefault);
  const defaultValue = memory ? "same" : "default";
  const name = harnessLabel(harness);
  const manualHint =
    harness === "opencode" ? "Enter a model ID (provider/model)" : "Enter a model ID";
  const showDefault = !query && (memory || !choices.some((choice) => choice.id === "default"));

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-col",
        inline ? "overflow-hidden rounded-lg border" : "flex-1",
      )}
    >
      {state.kind === "sign-in" && <PickerSignIn label={name} />}
      {state.kind !== "sign-in" && state.kind !== "unavailable" && (
        <div className="grid min-h-0 flex-1">
          <Command
            defaultValue={model ?? defaultValue}
            label={props.label ?? "Models"}
            viewport="fill"
          >
            <div className="p-2">
              <CommandInput
                placeholder={desktop ? `Search ${name} models` : manualHint}
                maxLength={500}
                value={search}
                onValueChange={setSearch}
              />
            </div>
            <div
              className={inline ? "flex h-64 flex-col" : "flex max-h-72 min-h-0 flex-1 flex-col"}
            >
              <CommandList>
                <CommandEmpty>
                  {desktop ? `No models match “${query}”.` : "Enter a valid model ID."}
                </CommandEmpty>
                <CommandGroup>
                  {showDefault && (
                    <CommandItem
                      aria-label={memory ? sameModelLabel : defaultModelLabel}
                      value={defaultValue}
                      onSelect={() => props.onSelect(undefined)}
                    >
                      {selectionMark(!model)}
                      <span className="grid min-w-0 gap-0.5">
                        <span>{memory ? sameModelLabel : defaultModelLabel}</span>
                        {!memory && (
                          <span className="truncate text-xs text-muted-foreground">
                            {nativeDefault
                              ? `Currently ${nativeDefault.name}`
                              : `${name} picks its own default`}
                          </span>
                        )}
                      </span>
                    </CommandItem>
                  )}
                  {choices.map((choice) => (
                    <CommandItem
                      key={choice.id}
                      aria-label={choice.name}
                      value={choice.id}
                      keywords={[choice.name, choice.provider ?? ""]}
                      title={choice.description}
                      onSelect={() => props.onSelect(choice.id)}
                    >
                      {selectionMark(
                        model === choice.id || (!memory && !model && choice.id === "default"),
                      )}
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="truncate">{choice.name}</span>
                        {choice.provider && (
                          <span className="truncate text-xs text-muted-foreground">
                            {choice.provider}
                          </span>
                        )}
                      </span>
                      {choice.saved && (
                        <span className="text-xs text-muted-foreground">Current</span>
                      )}
                    </CommandItem>
                  ))}
                </CommandGroup>
                {customModelAllowed(harness, query) &&
                  !choices.some((choice) => choice.id === query) && (
                    <CommandGroup heading="Custom model">
                      <CommandItem value={`Use ${query}`} onSelect={() => props.onSelect(query)}>
                        <span className="truncate">Use “{query}”</span>
                      </CommandItem>
                    </CommandGroup>
                  )}
              </CommandList>
            </div>
          </Command>
        </div>
      )}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t px-3 py-2 sm:flex-nowrap">
        <ModelCatalogStatus
          state={state}
          label={name}
          inspection={status.data?.find((entry) => entry.harness === harness)}
          onRetry={() => manual.mutate()}
        />
        {desktop && (
          <PendingButton
            type="button"
            variant="ghost"
            size="xs"
            pending={manual.isPending}
            onClick={() => manual.mutate()}
          >
            <RefreshCw aria-hidden="true" /> Refresh models
          </PendingButton>
        )}
      </div>
    </div>
  );
}
