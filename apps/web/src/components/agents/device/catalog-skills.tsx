import type {
  HarnessKind,
  SkillPackages,
  SkillUpdateFrequency,
} from "@substrate/contracts/harness-runtime";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useState } from "react";

import { ConfigurationList } from "./configuration-page";
import { SkillCatalogBrowser } from "./skill-catalog-browser";
import { SkillSearchPaused } from "@/api/agents/skill-catalog";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { SettingsCard, SettingsRow, SettingsSection } from "@/components/layout/settings-section";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDebouncedValue } from "@/hooks/timing/use-debounced-value";
import {
  skillPackageController,
  skillSearchOptions,
  skillSourceOptions,
  useSkillPackageMutations,
} from "@/queries/agents/skill-catalog";
import { Laptop, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

export type SkillCatalogView = "installed" | "discover" | "updates";

export function CatalogSkills({
  agentId,
  harness,
  available,
  packages,
  view,
  onBrowse,
}: {
  agentId: string;
  harness: HarnessKind;
  available: boolean;
  packages: UseQueryResult<SkillPackages>;
  view: SkillCatalogView;
  onBrowse: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const controller = skillPackageController(agentId, harness, available);
  const mutations = useSkillPackageMutations(userId, organizationId, agentId, harness, controller);
  const [query, setQuery] = useState("");
  // Debounce only query input; TanStack Query owns all fetched state.
  const debounced = useDebouncedValue(query.trim(), 400);
  const search = useQuery({
    ...skillSearchOptions(userId, debounced),
    enabled: view === "discover",
  });
  const [selected, setSelected] = useState<{ source: string; name?: string } | null>(null);
  const preview = useQuery({
    ...skillSourceOptions(userId, organizationId, agentId, selected?.source ?? "", controller),
    enabled: view === "discover" && !!selected && !!controller,
  });
  const removal = useStateDialog<string>();
  const removing = removal.value;
  const installed = packages.data?.skills ?? [];
  const busy =
    mutations.install.isPending || mutations.remove.isPending || mutations.update.isPending;
  let error: Error | null = null;
  if (view === "discover") error = mutations.install.error;
  if (view === "updates") error = mutations.update.error || mutations.frequency.error;
  let searchError: string | null = null;
  if (search.error instanceof SkillSearchPaused)
    searchError = "Search is paused to respect rate limits. Try again shortly.";
  else if (search.error)
    searchError = actionErrorMessage(
      search.error,
      "Try again later, or import a repository below.",
    );
  function updates() {
    const state = packages.data?.updates;
    if (!available)
      return (
        <ContentNotice
          variant="compact"
          icon={Laptop}
          title="Updates run on the home desktop"
          description="Open this agent there to change its schedule or update its skills."
        />
      );
    if (packages.isPending)
      return <ContentNotice variant="inline" title="Reading update settings…" />;
    if (!state)
      return (
        <ContentNotice
          variant="compact"
          tone="error"
          title="Could not read update settings"
          action={
            <Button variant="outline" size="sm" onClick={() => void packages.refetch()}>
              Try again
            </Button>
          }
        />
      );
    return (
      <SettingsSection
        title="Automatic updates"
        description="Choose how often to update skills from the catalog."
      >
        <SettingsCard>
          <div className="divide-y">
            <SettingsRow
              label="Update frequency"
              description="Updates wait until this agent is idle."
              control={
                <OptionSelect<SkillUpdateFrequency>
                  value={state.frequency}
                  disabled={busy || mutations.frequency.isPending}
                  onChange={(value) => mutations.frequency.mutate(value)}
                  options={[
                    { value: "daily", label: "Daily" },
                    { value: "weekly", label: "Weekly" },
                    { value: "manual", label: "Manual" },
                  ]}
                  trigger={{ "aria-label": "Skill update frequency" }}
                />
              }
            />
            <SettingsRow
              label="Last updated"
              description={
                state.lastSuccessAt ? (
                  <Timestamp value={new Date(state.lastSuccessAt).toISOString()} />
                ) : (
                  "No updates run yet."
                )
              }
              control={
                <PendingButton
                  variant="outline"
                  size="sm"
                  pending={mutations.update.isPending}
                  disabled={busy || installed.length === 0}
                  onClick={() =>
                    mutations.update.mutate(undefined, {
                      onSuccess: () => toast.success("Skills updated."),
                    })
                  }
                >
                  <RefreshCw /> Update now
                </PendingButton>
              }
            />
          </div>
          {state.error && <ContentNotice variant="inline" tone="error" title={state.error} />}
          <p className="text-sm text-muted-foreground">
            Custom skills are never changed. Built-in skills update with Substrate.
          </p>
          <p className="text-xs text-muted-foreground">
            Changes save automatically. Missed updates run when this desktop is back online.
          </p>
        </SettingsCard>
      </SettingsSection>
    );
  }
  return (
    <div className="grid min-w-0 gap-6">
      {view === "installed" && (
        <SettingsSection
          title="Catalog skills"
          description="Added from skills.sh."
          actions={
            <Button size="sm" onClick={onBrowse}>
              <Plus /> Add skill
            </Button>
          }
        >
          {available && packages.isPending && (
            <ContentNotice variant="inline" title="Reading installed skills…" />
          )}
          {packages.isError && (
            <ContentNotice
              variant="inline"
              tone="error"
              title="Could not read catalog skills."
              action={
                <Button variant="ghost" size="sm" onClick={() => void packages.refetch()}>
                  Try again
                </Button>
              }
            />
          )}
          {!packages.isError && installed.length > 0 && (
            <ConfigurationList label="Installed catalog skills">
              {installed.map((skill) => (
                <li key={skill.name}>
                  <Item className="group/row">
                    <ItemContent className="min-w-0">
                      <ItemTitle className="wrap-anywhere">{skill.name}</ItemTitle>
                      <ItemDescription className="wrap-anywhere">
                        {skill.description}
                      </ItemDescription>
                      <p className="text-xs wrap-anywhere text-muted-foreground">{skill.source}</p>
                    </ItemContent>
                    <ItemActions>
                      <RowActions label={`Actions for ${skill.name}`}>
                        <RowAction
                          destructive
                          label={`Remove ${skill.name}`}
                          disabled={busy || !available}
                          onClick={() => removal.open(skill.name)}
                        >
                          <Trash2 />
                        </RowAction>
                      </RowActions>
                    </ItemActions>
                  </Item>
                </li>
              ))}
            </ConfigurationList>
          )}
          {!packages.isError && !(available && packages.isPending) && installed.length === 0 && (
            <ContentNotice
              variant="inline"
              title={
                available
                  ? "No catalog skills added yet."
                  : "Open the home desktop to see installed skills."
              }
            />
          )}
        </SettingsSection>
      )}
      {view === "updates" && updates()}
      {view === "discover" && (
        <SkillCatalogBrowser
          query={query}
          onQuery={setQuery}
          results={search.data?.skills ?? []}
          searching={query.trim().length >= 2 && (query.trim() !== debounced || search.isFetching)}
          searchError={searchError}
          selected={selected}
          onSelect={(value) => {
            setSelected(value);
            mutations.install.reset();
          }}
          onBack={() => {
            setSelected(null);
            mutations.install.reset();
          }}
          preview={preview.data}
          previewPending={preview.isFetching}
          previewError={
            preview.error ? "Could not read this repository. Check the name and try again." : null
          }
          available={available}
          installed={installed.map((skill) => skill.name)}
          installing={mutations.install.isPending ? mutations.install.variables.name : null}
          onInstall={(source, name) =>
            mutations.install.mutate(
              { source, name },
              {
                onSuccess: () => toast.success(`${name} added.`),
              },
            )
          }
        />
      )}
      {error && (
        <ContentNotice
          variant="inline"
          tone="error"
          title="Could not complete this change. Make sure the agent is idle and try again."
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Remove ${removing}?`}
          description="This removes the catalog skill and stops updates for it on this agent. Your custom skills are not changed."
          confirmLabel="Remove skill"
          destructive
          pending={mutations.remove.isPending}
          error={mutations.remove.error}
          errorDescription="Could not remove this skill. Wait until the agent is idle and try again."
          onRestoreFocus={removal.restoreFocus}
          onClose={() => {
            removal.close();
            mutations.remove.reset();
          }}
          onConfirm={() =>
            mutations.remove.mutate(removing, {
              onSuccess: () => {
                removal.close();
                toast.success("Skill removed.");
              },
            })
          }
        />
      )}
    </div>
  );
}
