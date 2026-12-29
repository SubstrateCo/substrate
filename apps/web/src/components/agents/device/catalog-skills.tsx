import type {
  HarnessKind,
  SkillPackages,
  SkillUpdateFrequency,
} from "@substrate/contracts/harness-runtime";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useId, useState } from "react";

import { DesktopResourceBoundary } from "./configuration-page";
import { SkillCatalogBrowser } from "./skill-catalog-browser";
import { SkillSearchPaused } from "@/api/agents/skill-catalog";
import { CatalogRow } from "@/components/agents/catalog/catalog-row";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import {
  SettingsCard,
  SettingsList,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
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

const frequencyOptions: { value: SkillUpdateFrequency; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "manual", label: "Manual" },
];

export function CatalogSkills(props: {
  agentId: string;
  harness: HarnessKind;
  controller: ReturnType<typeof skillPackageController>;
  available: boolean;
  packages: UseQueryResult<SkillPackages>;
  view: SkillCatalogView;
  onBrowse: () => void;
}) {
  const id = useId();
  const { userId, organizationId } = useWorkspaceScope();
  const mutations = useSkillPackageMutations(
    userId,
    organizationId,
    props.agentId,
    props.harness,
    props.controller,
  );
  const [query, setQuery] = useState("");
  const term = query.trim();
  const debounced = useDebouncedValue(term, 400);
  const discovering = props.view === "discover";
  const search = useQuery({
    ...skillSearchOptions(userId, debounced),
    enabled: discovering,
  });
  const [selected, setSelected] = useState<{ source: string; name?: string } | null>(null);
  const preview = useQuery({
    ...skillSourceOptions(
      userId,
      organizationId,
      props.agentId,
      selected?.source ?? "",
      props.controller,
    ),
    enabled: discovering && !!selected && !!props.controller,
  });
  const removal = useStateDialog<string>();
  const installed = props.packages.data?.skills ?? [];
  const updates = props.packages.data?.updates;
  const busy =
    mutations.install.isPending || mutations.remove.isPending || mutations.update.isPending;

  const error =
    mutations.install.error ??
    (props.view === "updates" ? (mutations.update.error ?? mutations.frequency.error) : null);

  let searchError: string | null = null;
  if (search.error instanceof SkillSearchPaused)
    searchError = "Search is paused to respect rate limits. Try again shortly.";
  else if (search.error)
    searchError = actionErrorMessage(
      search.error,
      "Try again later, or import a repository below.",
    );

  return (
    <div className="grid min-w-0 gap-6">
      {props.view === "installed" && (
        <SettingsSection
          title="Catalog skills"
          actions={
            <Button size="sm" onClick={props.onBrowse}>
              <Plus /> Add skill
            </Button>
          }
        >
          <DesktopResourceBoundary
            available={props.available}
            variant="inline"
            unavailableTitle="Open the home desktop to see installed skills."
            loading={props.packages.isPending}
            loadingLabel="Reading installed skills…"
            error={props.packages.isError}
            errorTitle="Could not read catalog skills."
            onRetry={() => void props.packages.refetch()}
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
                          disabled={busy || !props.available}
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
      {props.view === "updates" && (
        <DesktopResourceBoundary
          available={props.available}
          unavailableTitle="Updates run on the home desktop"
          unavailableDescription="Open this agent there to change its schedule or update its skills."
          loading={props.packages.isPending}
          loadingView={<ContentNotice variant="inline" title="Reading update settings…" />}
          error={!props.packages.isPending && !updates}
          errorTitle="Could not read update settings"
          onRetry={() => void props.packages.refetch()}
        >
          {updates && (
            <SettingsSection title="Automatic updates">
              <SettingsCard
                divided
                footer={
                  <div className="grid gap-1">
                    {updates.error && (
                      <ContentNotice variant="inline" tone="error" title={updates.error} />
                    )}
                    <p className="text-sm text-muted-foreground">
                      Custom skills are never changed. Built-in skills update with Substrate.
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Changes save automatically. Missed updates run when this desktop is back
                      online.
                    </p>
                  </div>
                }
              >
                <SettingsSelect
                  id={`${id}-frequency`}
                  label="Update frequency"
                  description="Updates wait until this agent is idle."
                  value={updates.frequency}
                  disabled={busy || mutations.frequency.isPending}
                  onChange={(value) => mutations.frequency.mutate(value)}
                  options={frequencyOptions}
                  trigger={{ "aria-label": "Skill update frequency" }}
                />
                <SettingsRow
                  label="Last updated"
                  description={
                    updates.lastSuccessAt ? (
                      <Timestamp value={new Date(updates.lastSuccessAt).toISOString()} />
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
      )}
      {discovering && (
        <SkillCatalogBrowser
          query={query}
          onQuery={setQuery}
          results={search.data?.skills ?? []}
          searching={term.length >= 2 && (term !== debounced || search.isFetching)}
          searchError={searchError}
          selected={selected}
          onSelect={setSelected}
          preview={preview.data}
          previewPending={preview.isFetching}
          previewError={
            preview.error ? "Could not read this repository. Check the name and try again." : null
          }
          available={props.available}
          installed={installed.map((skill) => skill.name)}
          installing={mutations.install.isPending ? mutations.install.variables.name : null}
          onInstall={(source, name) => {
            if (mutations.install.isPending) return;
            toast.promise(mutations.install.mutateAsync({ source, name }), {
              loading: `Adding ${name}.`,
              success: `${name} added.`,
              error: `Could not add ${name}. Make sure the agent is idle and try again.`,
            });
          }}
        />
      )}
      {error && (
        <ContentNotice
          variant="inline"
          tone="error"
          title="Could not complete this change. Make sure the agent is idle and try again."
        />
      )}
      {removal.value && (
        <ConfirmDialog
          title={`Remove ${removal.value}?`}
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
            mutations.remove.mutate(removal.value!, {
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
