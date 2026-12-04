import type {
  HarnessAuthMethod,
  HarnessInspection,
  HarnessInstallAction,
  HarnessKind,
  HarnessModel,
} from "@substrate/contracts/harness-runtime";

import { useMutation, useQueries, useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import type { StartInstall } from "../install/harness-installer";
import type { StartSignIn } from "../sign-in/harness-account";
import { PickerSignIn } from "../sign-in/harness-account-view";
import { HarnessIcon } from "./harness-icon";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { harnessLabel, harnessOptions, harnessSetupState } from "@/lib/agents/harness/harness-meta";
import {
  type ModelCatalogState,
  modelCatalogState,
} from "@/lib/agents/harness/model-catalog-state";
import { pinCatalogs, type PinnedCatalogs } from "@/lib/agents/harness/pinned-catalogs";
import { harnessBridge } from "@/lib/desktop/bridges";
import { harnessModelsQueryOptions } from "@/queries/agents/harness/models";
import { harnessStatusQueryOptions } from "@/queries/agents/harness/status";
import { Check, ChevronDown, CircleAlert, Download, Laptop, RefreshCw } from "lucide-react";

type Choice = HarnessModel & { harness: HarnessKind; saved?: boolean };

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
  const fallback = { id: model, name: model, harness, saved: true };
  return { choices: [...choices, fallback], saved: fallback };
}

function PickerNote({
  icon,
  children,
  action,
}: {
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-48 items-start gap-2 text-xs text-muted-foreground sm:basis-0 [&>svg]:mt-px [&>svg]:size-4 [&>svg]:shrink-0">
      {icon}
      <div className="grid min-w-0 flex-1 gap-2">
        <p>{children}</p>
        {action}
      </div>
    </div>
  );
}

function UnavailableNote({
  label,
  inspection,
  onInstall,
}: {
  label: string;
  inspection?: HarnessInspection;
  onInstall?: (action: HarnessInstallAction) => void;
}) {
  const setup = inspection && harnessSetupState(inspection);
  if (setup?.kind === "install" || setup?.kind === "update-required") {
    const action = setup.kind === "install" ? "install" : "update";
    return (
      <PickerNote
        icon={<Laptop aria-hidden="true" />}
        action={
          onInstall && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="w-fit"
              disabled={setup.kind === "update-required" && setup.busy}
              onClick={() => onInstall(action)}
            >
              <Download aria-hidden="true" />
              {action === "install" ? `Install ${label}` : `Update ${label}`}
            </Button>
          )
        }
      >
        {setup.kind === "install"
          ? `${label} isn’t installed on this desktop.`
          : `This ${label} version is too old for Substrate.`}
      </PickerNote>
    );
  }
  if (setup?.kind === "missing")
    return (
      <PickerNote
        icon={<Laptop aria-hidden="true" />}
        action={
          <TextLink href={setup.docsUrl} className="w-fit">
            {label} setup guide
          </TextLink>
        }
      >
        {setup.message}
      </PickerNote>
    );
  return (
    <PickerNote icon={<Laptop aria-hidden="true" />}>
      {label} isn’t installed on this desktop. Install it, then refresh.
    </PickerNote>
  );
}

function ModelCatalogStatus({
  state,
  label,
  inspection,
  onRetry,
  onInstall,
}: {
  state: ModelCatalogState;
  label: string;
  inspection?: HarnessInspection;
  onRetry: () => void;
  onInstall?: (action: HarnessInstallAction) => void;
}) {
  switch (state.kind) {
    case "desktop-required":
      return (
        <PickerNote icon={<Laptop aria-hidden="true" />}>
          Open Substrate on your desktop to see {label}’s models. Until then, the agent uses the
          default model.
        </PickerNote>
      );
    case "error":
      return (
        <PickerNote
          icon={<CircleAlert aria-hidden="true" className="text-destructive" />}
          action={
            <Button type="button" size="xs" variant="outline" className="w-fit" onClick={onRetry}>
              <RefreshCw aria-hidden="true" />
              Try again
            </Button>
          }
        >
          <span role="alert">We couldn’t load {label}’s models.</span>
        </PickerNote>
      );
    case "unavailable":
      return <UnavailableNote label={label} inspection={inspection} onInstall={onInstall} />;
    case "loading":
      return <PickerNote icon={<Spinner aria-hidden="true" />}>Loading {label} models</PickerNote>;
    case "sign-in":
    case "ready":
      return null;
  }
}
function useModelCatalogs({
  userId,
  organizationId,
  agentId,
  open,
  harness,
  browseHarness,
  searching,
}: {
  userId: string;
  organizationId: string;
  agentId?: string;
  open: boolean;
  harness: HarnessKind;
  browseHarness: HarnessKind;
  searching: boolean;
}) {
  const available = !!harnessBridge();
  const status = useQuery({
    ...harnessStatusQueryOptions(userId, organizationId),
    enabled: available,
  });
  // Every harness is offered: a missing one shows how to install it.
  const options = harnessOptions;
  const includesHarness = (value: HarnessKind) => searching || value === browseHarness;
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
  const choices: Choice[] = harnessOptions.flatMap((option, index) =>
    (shown[index]?.models ?? []).map((item) => ({ ...item, harness: option.value })),
  );
  const selectedIndex = harnessOptions.findIndex((option) => option.value === browseHarness);
  const selected = catalogs[selectedIndex];
  const selectedCatalog = shown[selectedIndex];
  const groups = harnessOptions.filter(
    (option, index) =>
      (shown[index]?.status ?? "ready") === "ready" && includesHarness(option.value),
  );
  const showError =
    !selectedCatalog || (manual.submittedAt > 0 && selected.errorUpdatedAt >= manual.submittedAt);
  return {
    available,
    options,
    inspection: status.data?.find((entry) => entry.harness === browseHarness),
    choices,
    groups,
    state: modelCatalogState({
      desktop: available,
      catalog: selectedCatalog,
      loading: selected.isPending && selected.fetchStatus === "fetching",
      error: showError ? selected.error : null,
    }),
    refreshing: manual.isPending,
    refresh: () => manual.mutate(),
  };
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

function ModelList({
  groups,
  choices,
  query,
  harness,
  model,
  browseHarness,
  customAllowed,
  memory = false,
  onSelect,
}: {
  groups: { value: HarnessKind; label: string }[];
  choices: Choice[];
  query: string;
  harness: HarnessKind;
  model?: string;
  browseHarness: HarnessKind;
  customAllowed: boolean;
  memory?: boolean;
  onSelect: (harness: HarnessKind, id: string) => void;
}) {
  return (
    <CommandList className="min-h-0 flex-1">
      <CommandEmpty>No models match “{query}”.</CommandEmpty>
      {groups.map((option) => {
        const nativeDefault = choices.find(
          (choice) => choice.harness === option.value && choice.isDefault,
        );
        const models = choices.filter((choice) => choice.harness === option.value);
        return (
          <CommandGroup key={option.value} heading={query ? option.label : undefined}>
            {!query && (memory || !models.some((choice) => choice.id === "default")) && (
              <CommandItem
                aria-label={memory ? "Same as the agent's model" : defaultModelLabel}
                value={`${option.value}/${memory ? "same" : "default"}`}
                onSelect={() => onSelect(option.value, "")}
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
                onSelect={() => onSelect(choice.harness, choice.id)}
              />
            ))}
          </CommandGroup>
        );
      })}
      {customAllowed &&
        !choices.some((choice) => choice.harness === browseHarness && choice.id === query) && (
          <CommandGroup heading="Custom model">
            <CommandItem value={`Use ${query}`} onSelect={() => onSelect(browseHarness, query)}>
              <span className="truncate">Use “{query}”</span>
            </CommandItem>
          </CommandGroup>
        )}
    </CommandList>
  );
}

function PickerBody({
  state,
  label,
  onSignIn,
  children,
}: {
  state: ModelCatalogState;
  label: string;
  onSignIn?: (method: HarnessAuthMethod) => void;
  children: ReactNode;
}) {
  if (state.kind === "sign-in")
    return <PickerSignIn label={label} methods={state.methods} onSignIn={onSignIn} />;
  if (state.kind === "unavailable") return null;
  return children;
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
  const catalogs = useModelCatalogs({
    userId,
    organizationId,
    agentId,
    open,
    harness,
    browseHarness,
    searching: !!query,
  });
  const { available, options, groups, state, refreshing, refresh } = catalogs;
  const { choices, saved } = withSavedModel(catalogs.choices, harness, model);
  const modelName = saved?.name ?? (memory ? "Same as the agent's model" : defaultModelLabel);
  const label = harnessLabel(harness);
  const selectedLabel = harnessLabel(browseHarness);
  const defaultChoice = memory ? "same" : "default";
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
              options={options}
              onValueChange={chooseHarness}
            />
          </div>
        )}
        <PickerBody
          state={state}
          label={selectedLabel}
          onSignIn={
            onSignIn &&
            ((method) => {
              setOpen(false);
              onSignIn(browseHarness, method);
            })
          }
        >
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
            <ModelList
              groups={memory ? groups.filter((group) => group.value === harness) : groups}
              choices={memory ? choices.filter((choice) => choice.harness === harness) : choices}
              memory={memory}
              query={query}
              harness={harness}
              model={model}
              browseHarness={browseHarness}
              customAllowed={customModelAllowed(browseHarness, query)}
              onSelect={select}
            />
          </Command>
        </PickerBody>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t px-3 py-2 sm:flex-nowrap">
          <ModelCatalogStatus
            state={state}
            label={selectedLabel}
            inspection={catalogs.inspection}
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
            pending={refreshing}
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
