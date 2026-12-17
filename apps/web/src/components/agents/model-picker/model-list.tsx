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
import {
  customModelAllowed,
  withSavedModel,
  type ModelChoice,
} from "@/lib/agents/harness/model-choices";
import { pinCatalogs, type PinnedCatalogs } from "@/lib/agents/harness/pinned-catalogs";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { cn } from "cn";
import { Check, RefreshCw } from "lucide-react";

export const defaultModelLabel = "Default model";
export const sameModelLabel = "Same as the agent's model";

function SelectionMark({ checked }: { checked: boolean }) {
  return (
    <Check aria-hidden="true" className={cn("size-3.5", checked ? "text-primary" : "invisible")} />
  );
}

function ModelItem({
  choice,
  checked,
  onSelect,
}: {
  choice: ModelChoice;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      aria-label={choice.name}
      value={choice.id}
      keywords={[choice.name, choice.provider ?? ""]}
      title={choice.description}
      onSelect={onSelect}
    >
      <SelectionMark checked={checked} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate">{choice.name}</span>
        {choice.provider && (
          <span className="truncate text-xs text-muted-foreground">{choice.provider}</span>
        )}
      </span>
      {choice.saved && <span className="text-xs text-muted-foreground">Current</span>}
    </CommandItem>
  );
}

/**
 * The models of one harness on this desktop, with its sign-in, setup and refresh notes. The open
 * list keeps the catalog it first showed; only "Refresh models" replaces it.
 */
// T3 Code's model rows, adapted to our native bridge and UI primitives.
// Source: pingdotgg/t3code/apps/web/src/components/chat (MIT, icons/LICENSE).
export function ModelList({
  local = true,
  agentId,
  harness,
  model,
  memory = false,
  inline = false,
  label = "Models",
  onSelect,
}: {
  local?: boolean;
  agentId?: string;
  harness: HarnessKind;
  model: string | undefined;
  /** Lists the memory model: the default choice reuses the agent's model. */
  memory?: boolean;
  /** Shown in the page instead of a popover, so the list takes a fixed height. */
  inline?: boolean;
  label?: string;
  onSelect: (model: string | undefined) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [search, setSearch] = useState("");
  const query = search.trim();
  const desktop = local && !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: desktop,
  });
  const catalog = useQuery({
    ...harnessModelsQueryOptions(userId, organizationId, harness, agentId),
    enabled: desktop,
  });
  const [pinnedState, setPinned] = useState<PinnedCatalogs>({});
  const pinned = pinCatalogs(pinnedState, [{ harness, catalog: catalog.data }], true);
  if (pinned !== pinnedState) setPinned(pinned);
  const shown = desktop ? (pinned[harness] ?? catalog.data) : undefined;
  // A manual refresh owns the spinner and its errors; background refetches stay silent.
  const manual = useMutation({
    mutationFn: async () => {
      await catalog.refetch();
      setPinned({});
    },
  });
  const refresh = () => manual.mutate();
  const showError =
    !shown || (manual.submittedAt > 0 && catalog.errorUpdatedAt >= manual.submittedAt);
  const state = modelCatalogState({
    desktop,
    catalog: shown,
    loading: catalog.isPending && catalog.fetchStatus === "fetching",
    error: showError ? catalog.error : null,
  });
  const { choices } = withSavedModel(shown?.models ?? [], model);
  const nativeDefault = choices.find((choice) => choice.isDefault);
  const defaultValue = memory ? "same" : "default";
  const name = harnessLabel(harness);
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
          <Command defaultValue={model ?? defaultValue} label={label}>
            <div className="p-2">
              <CommandInput
                placeholder={`Search ${name} models`}
                maxLength={500}
                value={search}
                onValueChange={setSearch}
              />
            </div>
            <div
              className={inline ? "flex h-64 flex-col" : "flex max-h-72 min-h-0 flex-1 flex-col"}
            >
              <CommandList viewport="fill">
                <CommandEmpty>No models match “{query}”.</CommandEmpty>
                <CommandGroup>
                  {!query && (memory || !choices.some((choice) => choice.id === "default")) && (
                    <CommandItem
                      aria-label={memory ? sameModelLabel : defaultModelLabel}
                      value={defaultValue}
                      onSelect={() => onSelect(undefined)}
                    >
                      <SelectionMark checked={!model} />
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
                    <ModelItem
                      key={choice.id}
                      choice={choice}
                      checked={
                        model === choice.id || (!memory && !model && choice.id === "default")
                      }
                      onSelect={() => onSelect(choice.id)}
                    />
                  ))}
                </CommandGroup>
                {customModelAllowed(harness, query) &&
                  !choices.some((choice) => choice.id === query) && (
                    <CommandGroup heading="Custom model">
                      <CommandItem value={`Use ${query}`} onSelect={() => onSelect(query)}>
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
          onRetry={refresh}
        />
        <PendingButton
          type="button"
          variant="ghost"
          size="xs"
          disabled={!desktop}
          pending={manual.isPending}
          onClick={refresh}
        >
          <RefreshCw aria-hidden="true" />
          Refresh models
        </PendingButton>
      </div>
    </div>
  );
}
