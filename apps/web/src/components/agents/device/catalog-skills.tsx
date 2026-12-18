import type {
  HarnessKind,
  SkillPackages,
  SkillUpdateFrequency,
} from "@substrate/contracts/harness-runtime";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useState } from "react";

import { DesktopResourceBoundary } from "./configuration-page";
import { SkillCatalogBrowser } from "./skill-catalog-browser";
import { SkillSearchPaused } from "@/api/agents/skill-catalog";
import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { OptionSelect } from "@/components/forms/option-select";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import {
  SettingsCard,
  SettingsList,
  SettingsRow,
  SettingsSection,
} from "@/components/layout/settings";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDebouncedValue } from "@/hooks/timing/use-debounced-value";
import {
  type skillPackageController,
  skillSearchOptions,
  skillSourceOptions,
  useSkillPackageMutations,
} from "@/queries/agents/skill-catalog";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

export type SkillCatalogView = "installed" | "discover" | "updates";

export function CatalogSkills({
  agentId,
  harness,
  controller,
  available,
  packages,
  view,
  onBrowse,
}: {
  agentId: string;
  harness: HarnessKind;
  controller: ReturnType<typeof skillPackageController>;
  available: boolean;
  packages: UseQueryResult<SkillPackages>;
  view: SkillCatalogView;
  onBrowse: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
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
    return (
      <DesktopResourceBoundary
        available={available}
        unavailableTitle="Updates run on the home desktop"
        unavailableDescription="Open this agent there to change its schedule or update its skills."
        loading={packages.isPending}
        loadingView={<ContentNotice variant="inline" title="Reading update settings…" />}
        error={!packages.isPending && !state}
        errorTitle="Could not read update settings"
        onRetry={() => void packages.refetch()}
      >
        {state && (
          <SettingsSection title="Automatic updates">
            <SettingsCard
              divided
              footer={
                <div className="grid gap-1">
                  {state.error && (
                    <ContentNotice variant="inline" tone="error" title={state.error} />
                  )}
                  <p className="text-sm text-muted-foreground">
                    Custom skills are never changed. Built-in skills update with Substrate.
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Changes save automatically. Missed updates run when this desktop is back online.
                  </p>
                </div>
              }
            >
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
            </SettingsCard>
          </SettingsSection>
        )}
      </DesktopResourceBoundary>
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
          <DesktopResourceBoundary
            available={available}
            variant="inline"
            unavailableTitle="Open the home desktop to see installed skills."
            loading={packages.isPending}
            loadingLabel="Reading installed skills…"
            error={packages.isError}
            errorTitle="Could not read catalog skills."
            onRetry={() => void packages.refetch()}
          >
            {installed.length > 0 ? (
              <SettingsList label="Installed catalog skills">
                {installed.map((skill) => (
                  <CatalogRow
                    key={skill.name}
                    name={skill.name}
                    detail={
                      <>
                        <span className="block">{skill.description}</span>
                        <span className="block text-xs">{skill.source}</span>
                      </>
                    }
                    actions={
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
                    }
                  />
                ))}
              </SettingsList>
            ) : (
              <ContentNotice variant="inline" title="No catalog skills added yet." />
            )}
          </DesktopResourceBoundary>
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
              { onSuccess: () => toast.success(`${name} added.`) },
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
