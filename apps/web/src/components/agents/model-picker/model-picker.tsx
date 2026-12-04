import type { HarnessKind, HarnessModel } from "@substrate/contracts/harness-runtime";

import { useMutation, useQueries, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { StartInstall } from "../install/harness-installer";
import { PickerSignIn, type StartSignIn } from "../sign-in/harness-account";
import { ModelCatalogStatus } from "./harness-availability";
import claude from "./icons/claude.svg";
import codex from "./icons/codex.svg";
import opencodeDark from "./icons/opencode-dark.svg";
import opencodeLight from "./icons/opencode-light.svg";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Image } from "@/components/ui/image";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel, harnessOptions } from "@/lib/agents/harness/harness-meta";
import { modelCatalogState } from "@/lib/agents/harness/model-catalog-state";
import { pinCatalogs, type PinnedCatalogs } from "@/lib/agents/harness/pinned-catalogs";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { Check, ChevronDown, RefreshCw } from "lucide-react";

type Choice = HarnessModel & { harness: HarnessKind; saved?: boolean };

const icons = { claude, codex };

function HarnessIcon({ harness, compact = false }: { harness: HarnessKind; compact?: boolean }) {
  const size = compact ? "size-3" : "size-4";
  const mark =
    harness === "opencode" ? (
      <span aria-hidden="true" className={`${size} shrink-0`}>
        <Image src={opencodeLight} darkSrc={opencodeDark} className="size-full object-contain" />
      </span>
    ) : (
      <Image
        src={icons[harness]}
        className={`${size} shrink-0 object-contain ${harness === "codex" ? "dark:invert" : ""}`}
      />
    );
  if (compact) return mark;
  return (
    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center">
      {mark}
    </span>
  );
}

const defaultModelLabel = "Default model";

// oxlint-disable-next-line react/only-export-components -- Keep the picker query policy beside its consumer and unit test.
export function shouldLoadModelCatalog({
  selected,
  open,
  installed,
  inView,
}: {
  selected: boolean;
  open: boolean;
  installed: boolean;
  inView: boolean;
}) {
  return selected || (open && (installed || inView));
}

function withSavedModel(choices: Choice[], harness: HarnessKind, model: string | undefined) {
  const saved = choices.find((choice) => choice.harness === harness && choice.id === model);
  if (saved || !model) return { choices, saved };
  const fallback: Choice = { id: model, name: model, harness, saved: true };
  return { choices: [...choices, fallback], saved: fallback };
}

function customModelAllowed(harness: HarnessKind, query: string) {
  return query.length > 0 && (harness !== "opencode" || /^[^/\s]+\/\S+$/.test(query));
}

function choiceKey(choice: Choice) {
  return `${choice.harness}/${choice.id}`;
}

function ModelItem({
  choice,
  groupLabel,
  query,
  checked,
  onSelect,
}: {
  choice: Choice;
  groupLabel: string;
  query: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      aria-label={choice.name}
      value={choiceKey(choice)}
      keywords={[choice.name, choice.provider ?? "", groupLabel]}
      title={choice.description}
      onSelect={onSelect}
    >
      <Check aria-hidden="true" className={`size-3.5 ${checked ? "text-primary" : "invisible"}`} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate">{choice.name}</span>
        {(query || choice.provider) && (
          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {query && <HarnessIcon harness={choice.harness} compact />}
            <span className="truncate">
              {[query && groupLabel, choice.provider !== groupLabel && choice.provider]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
        )}
      </span>
      {choice.saved && <span className="text-xs text-muted-foreground">Current</span>}
    </CommandItem>
  );
}

// T3 Code's grouped model rows, adapted to our native bridge and UI primitives.
// Source: pingdotgg/t3code/apps/web/src/components/chat (MIT, icons/LICENSE).
export function ModelPicker({
  id,
  agentId,
  harness,
  model,
  disabled,
  onChange,
  onSignIn,
  onInstall,
  memory = false,
}: {
  id?: string;
  agentId?: string;
  harness: HarnessKind;
  model?: string;
  disabled: boolean;
  memory?: boolean;
  onChange: (harness: HarnessKind, model: string | undefined) => void;
  onSignIn?: StartSignIn;
  onInstall?: StartInstall;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [open, setOpen] = useState(false);
  const [browseOverride, setBrowseOverride] = useState<HarnessKind>();
  const [search, setSearch] = useState("");
  const browseHarness = browseOverride ?? harness;
  const query = search.trim();
  const available = !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: available,
  });
  // Every harness is offered: a missing one shows how to install it.
  const includesHarness = (value: HarnessKind) => !!query || value === browseHarness;
  // The closed picker needs only the saved model's label.
  const prefetch = (value: HarnessKind) =>
    shouldLoadModelCatalog({
      selected: value === harness,
      open,
      installed: !!status.data,
      inView: includesHarness(value),
    });
  const catalogs = useQueries({
    queries: harnessOptions.map((option) => ({
      ...harnessModelsQueryOptions(userId, organizationId, option.value, agentId),
      enabled: available && prefetch(option.value),
    })),
  });
  // While open, show the catalogs as they first appeared. Only "Refresh models" replaces them.
  const [pinnedState, setPinned] = useState<PinnedCatalogs>({});
  const pinned = pinCatalogs(
    pinnedState,
    harnessOptions.map((option, index) => ({
      harness: option.value,
      catalog: catalogs[index]?.data,
    })),
    open,
  );
  if (pinned !== pinnedState) setPinned(pinned);
  const shown = harnessOptions.map(
    (option, index) => pinned[option.value] ?? catalogs[index]?.data,
  );
  // A manual refresh owns the spinner and its errors; background refetches stay silent.
  const manual = useMutation({
    mutationFn: async () => {
      await Promise.all(
        catalogs.flatMap((catalog, index) =>
          includesHarness(harnessOptions[index]!.value) ? [catalog.refetch()] : [],
        ),
      );
      setPinned({});
    },
  });
  const refresh = () => manual.mutate();
  const selectedIndex = harnessOptions.findIndex((option) => option.value === browseHarness);
  const selected = catalogs[selectedIndex];
  const selectedCatalog = shown[selectedIndex];
  const groups = harnessOptions.filter(
    (option, index) =>
      (shown[index]?.status ?? "ready") === "ready" && includesHarness(option.value),
  );
  const showError =
    !selectedCatalog || (manual.submittedAt > 0 && selected.errorUpdatedAt >= manual.submittedAt);
  const state = modelCatalogState({
    desktop: available,
    catalog: selectedCatalog,
    loading: selected.isPending && selected.fetchStatus === "fetching",
    error: showError ? selected.error : null,
  });
  const { choices, saved } = withSavedModel(
    harnessOptions.flatMap((option, index) =>
      (shown[index]?.models ?? []).map((item) => ({ ...item, harness: option.value })),
    ),
    harness,
    model,
  );
  const modelName = saved?.name ?? (memory ? "Same as the agent's model" : defaultModelLabel);
  const label = harnessLabel(harness);
  const selectedLabel = harnessLabel(browseHarness);
  const defaultChoice = memory ? "same" : "default";
  const listGroups = memory ? groups.filter((group) => group.value === harness) : groups;
  const listChoices = memory ? choices.filter((choice) => choice.harness === harness) : choices;
  function select(nextHarness: HarnessKind, id: string) {
    onChange(nextHarness, id || undefined);
    setOpen(false);
  }
  function chooseHarness(value: HarnessKind) {
    setBrowseOverride(value);
    setSearch("");
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) {
          setBrowseOverride(undefined);
          setSearch("");
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          size="selection"
          disabled={disabled}
          aria-label={`${memory ? "Memory model" : "Model"}: ${modelName}, ${label}`}
          className="w-full justify-start text-left"
        >
          <HarnessIcon harness={harness} />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate">{modelName}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">{label}</span>
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        variant="reference"
        align="start"
        side="bottom"
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-88 max-w-(--radix-popover-content-available-width) sm:w-(--radix-popover-trigger-width) sm:min-w-88"
        aria-label="Choose a model"
      >
        {!memory && (
          <div className="border-b p-2">
            <SegmentedControl
              aria-label="Runtime"
              value={browseHarness}
              options={harnessOptions}
              onValueChange={chooseHarness}
            />
          </div>
        )}
        {state.kind === "sign-in" && (
          <PickerSignIn
            label={selectedLabel}
            methods={state.methods}
            onSignIn={
              onSignIn &&
              ((method) => {
                setOpen(false);
                onSignIn(browseHarness, method);
              })
            }
          />
        )}
        {state.kind !== "sign-in" && state.kind !== "unavailable" && (
          <Command
            key={`${open}/${browseHarness}`}
            className="min-h-0 flex-1"
            defaultValue={`${browseHarness}/${browseHarness === harness && model ? model : defaultChoice}`}
          >
            <div className="p-2">
              <CommandInput
                placeholder={`Search ${available ? "all models" : "models"}`}
                maxLength={500}
                value={search}
                onValueChange={setSearch}
              />
            </div>
            <CommandList className="min-h-0 flex-1">
              <CommandEmpty>No models match “{query}”.</CommandEmpty>
              {listGroups.map((option) => {
                const nativeDefault = listChoices.find(
                  (choice) => choice.harness === option.value && choice.isDefault,
                );
                const models = listChoices.filter((choice) => choice.harness === option.value);
                return (
                  <CommandGroup key={option.value} heading={query ? option.label : undefined}>
                    {!query && (memory || !models.some((choice) => choice.id === "default")) && (
                      <CommandItem
                        aria-label={memory ? "Same as the agent's model" : defaultModelLabel}
                        value={`${option.value}/${memory ? "same" : "default"}`}
                        onSelect={() => select(option.value, "")}
                      >
                        <Check
                          aria-hidden="true"
                          className={`size-3.5 ${harness === option.value && !model ? "text-primary" : "invisible"}`}
                        />
                        <span className="grid min-w-0 gap-0.5">
                          <span>{memory ? "Same as the agent's model" : defaultModelLabel}</span>
                          {!memory && (
                            <span className="truncate text-xs text-muted-foreground">
                              {nativeDefault
                                ? `Currently ${nativeDefault.name}`
                                : `${option.label} picks its own default`}
                            </span>
                          )}
                        </span>
                      </CommandItem>
                    )}
                    {models.map((choice) => (
                      <ModelItem
                        key={choiceKey(choice)}
                        choice={choice}
                        groupLabel={option.label}
                        query={query}
                        checked={
                          harness === choice.harness &&
                          (model === choice.id || (!memory && !model && choice.id === "default"))
                        }
                        onSelect={() => select(choice.harness, choice.id)}
                      />
                    ))}
                  </CommandGroup>
                );
              })}
              {customModelAllowed(browseHarness, query) &&
                !listChoices.some(
                  (choice) => choice.harness === browseHarness && choice.id === query,
                ) && (
                  <CommandGroup heading="Custom model">
                    <CommandItem
                      value={`Use ${query}`}
                      onSelect={() => select(browseHarness, query)}
                    >
                      <span className="truncate">Use “{query}”</span>
                    </CommandItem>
                  </CommandGroup>
                )}
            </CommandList>
          </Command>
        )}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t px-3 py-2 sm:flex-nowrap">
          <ModelCatalogStatus
            state={state}
            label={selectedLabel}
            inspection={status.data?.find((entry) => entry.harness === browseHarness)}
            onRetry={refresh}
            onInstall={
              onInstall &&
              ((action) => {
                setOpen(false);
                onInstall(browseHarness, action);
              })
            }
          />
          <PendingButton
            type="button"
            variant="ghost"
            size="xs"
            disabled={!available}
            pending={manual.isPending}
            onClick={refresh}
          >
            <RefreshCw aria-hidden="true" />
            Refresh models
          </PendingButton>
        </div>
      </PopoverContent>
    </Popover>
  );
}
