import { startupSkillIds, startupSkills } from "@substrate/contracts/agent-tools";
import { saveSkillInput, type SaveSkillInput } from "@substrate/contracts/agents";
import { type HarnessKind, type HarnessSkill } from "@substrate/contracts/harness-runtime";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { McpConnections } from "../mcp/mcp-connections";
import { CatalogSkills, type SkillCatalogView } from "./catalog-skills";
import {
  BuiltInGroup,
  CatalogRow,
  ConfigurationList,
  ConfigurationSearch,
  ConfigurationStatus,
} from "./configuration-page";
import { matchesSearch, type AgentSection } from "./configuration-sections";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useStateDialog } from "@/components/feedback/dialogs/use-state-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { GroupTitle } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAgentConfigurationMutations } from "@/queries/agents/configuration-mutations";
import {
  localAgentConfiguration,
  localConfigurationOptions,
} from "@/queries/agents/local-configuration";
import { skillPackageController, skillPackagesOptions } from "@/queries/agents/skill-catalog";
import { Pencil, Plus, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

const skillName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function toSkillName(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
}

function openingName(skill?: HarnessSkill) {
  if (!skill) return "";
  if (skillName.test(skill.name)) return skill.name;
  return skillName.test(skill.id) ? skill.id : toSkillName(skill.name);
}

const skillFields = saveSkillInput.omit({ id: true }).extend({
  name: z
    .string()
    .trim()
    .min(1, "Enter a skill name.")
    .max(64, "Use a skill name of 64 characters or fewer.")
    .refine(
      (value) => !value || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value),
      "Use lowercase words separated by hyphens for the skill name.",
    ),
});

const contentLimit = 100_000;

function contentHint(length: number) {
  const format = "Markdown: steps, examples, and links the agent should follow.";
  if (length < contentLimit * 0.8) return format;
  return `${format} ${length.toLocaleString("en-US")} of ${contentLimit.toLocaleString("en-US")} characters.`;
}

function SkillEditor({
  skill,
  pending,
  error: saveError,
  onClose,
  onSave,
  onRestoreFocus,
}: {
  skill?: HarnessSkill;
  pending: boolean;
  error?: Error | null;
  onClose: () => void;
  onSave: (input: SaveSkillInput) => void;
  onRestoreFocus?: () => void;
}) {
  const error = saveError
    ? actionErrorMessage(saveError, "We couldn’t save this skill. Try again.")
    : undefined;
  const form = useForm({
    defaultValues: {
      name: openingName(skill),
      description: skill?.description ?? "",
      content: skill?.content ?? "",
    },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: skillFields },
    onSubmit: ({ value }) => {
      if (pending) return;
      const parsed = skillFields.parse(value);
      onSave(skill?.id ? { ...parsed, id: skill.id } : parsed);
    },
  });
  return (
    <form.Subscribe selector={(state) => state.isSubmitting}>
      {(isSubmitting) => (
        <FormDialog
          title={skill ? `Edit ${openingName(skill)}` : "New skill"}
          saveLabel={skill ? "Save" : "Create skill"}
          size="lg"
          description="A skill is a short guide the agent opens when a task matches its description. It’s saved as a file in this agent’s folder on this desktop."
          pending={pending || isSubmitting}
          onClose={onClose}
          onSubmit={() => form.handleSubmit()}
          error={error}
          onRestoreFocus={onRestoreFocus}
        >
          <form.Field name="name">
            {(field) => (
              <FormTextField
                field={{
                  state: field.state,
                  handleChange: field.handleChange,
                  validate: field.validate,
                  handleBlur: () => {
                    const name = toSkillName(field.state.value);
                    if (name && name !== field.state.value) field.handleChange(name);
                    field.handleBlur();
                  },
                }}
                id="skill-name"
                label="Skill name"
                description="Words joined by hyphens, like release-notes. Other words are joined for you."
                placeholder="For example: release-notes"
                required
                maxLength={64}
              />
            )}
          </form.Field>
          <form.Field name="description">
            {(field) => (
              <FormTextField
                field={field}
                id="skill-description"
                label="When to use it"
                description="The agent reads this to decide when the skill applies. Name the task and the trigger."
                placeholder="For example: Draft release notes from merged work when asked for a changelog."
                multiline
                rows={2}
                maxLength={2000}
              />
            )}
          </form.Field>
          <form.Field name="content">
            {(field) => (
              <FormTextField
                field={field}
                id="skill-content"
                label="Instructions"
                description={contentHint(field.state.value.length)}
                placeholder={
                  "# Release notes\n\n1. Collect merged work since the last release.\n2. Group changes by area."
                }
                multiline
                rows={12}
                className="field-sizing-fixed max-h-96 min-h-48 overflow-y-auto font-mono text-xs"
                maxLength={contentLimit}
              />
            )}
          </form.Field>
        </FormDialog>
      )}
    </form.Subscribe>
  );
}

function skillLists(scannedSkills: HarnessSkill[] | undefined, showDefaults: boolean) {
  if (!scannedSkills) return { skills: [], managedSkills: showDefaults ? startupSkills : [] };
  const isStartupSkill = (skill: HarnessSkill) => startupSkillIds.includes(skill.id);
  return {
    skills: scannedSkills.filter((skill) => !isStartupSkill(skill)),
    managedSkills: scannedSkills.filter(isStartupSkill),
  };
}

type ConfigurationDialog =
  | { kind: "editSkill"; id?: string }
  | { kind: "deleteSkill"; skill: { id: string; name: string } }
  | { kind: "reset" };

export function AgentConfiguration({
  agentId,
  harness,
  section,
  homeDevice,
}: {
  agentId: string;
  harness: HarnessKind;
  section: AgentSection;
  homeDevice: { name: string; current: boolean } | null;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const local = localAgentConfiguration(
    userId,
    organizationId,
    agentId,
    harness,
    !!homeDevice?.current,
  );
  const available = !!local;
  const container = useRef<HTMLDivElement>(null);
  const {
    value: dialog,
    open,
    close,
    restoreFocus,
  } = useStateDialog<ConfigurationDialog>(container);
  const configuration = useQuery(localConfigurationOptions(userId, local));
  const packages = useQuery(
    skillPackagesOptions(
      userId,
      organizationId,
      agentId,
      harness,
      skillPackageController(agentId, harness, available),
    ),
  );
  const { save, remove, reset } = useAgentConfigurationMutations(local);
  const [view, setView] = useState<SkillCatalogView>("installed");
  const [query, setQuery] = useState("");
  const { skills: allSkills, managedSkills } = skillLists(configuration.data?.skills, !available);
  const skills = allSkills.filter(
    (skill) => !packages.data?.skills.some((item) => item.name === skill.id),
  );
  const shown = skills.filter((skill) =>
    matchesSearch(query, openingName(skill), skill.description),
  );
  const fetching = configuration.isFetching;
  function dialogs() {
    switch (dialog?.kind) {
      case "editSkill":
        return (
          <SkillEditor
            skill={allSkills.find((item) => item.id === dialog.id)}
            pending={save.isPending}
            error={save.error}
            onRestoreFocus={restoreFocus}
            onClose={() => {
              close();
              save.reset();
            }}
            onSave={(input) =>
              save.mutate(input, {
                onSuccess: () => {
                  toast.success("Skill saved.");
                  close();
                },
              })
            }
          />
        );
      case "reset":
        return (
          <ConfirmDialog
            title="Reset Substrate defaults?"
            description="This replaces the Substrate part of the agent’s instructions file and its Substrate skills on this device with the saved agent settings. Local edits to Substrate skills are lost. The rest of the instructions file, your other skills and MCP connections are not changed."
            confirmLabel="Reset defaults"
            errorDescription="We couldn’t reset the defaults. Try again."
            destructive
            pending={reset.isPending}
            error={reset.error}
            onRestoreFocus={restoreFocus}
            onConfirm={() =>
              reset.mutate(undefined, {
                onSuccess: () => {
                  toast.success("Substrate defaults reset.");
                  close();
                },
              })
            }
            onClose={() => {
              close();
              reset.reset();
            }}
          />
        );
      case "deleteSkill":
        return (
          <ConfirmDialog
            title={`Delete ${dialog.skill.name}?`}
            description="This deletes the skill’s file from this agent’s folder on this desktop. New sessions won’t use it. You can’t undo this."
            confirmLabel="Delete skill"
            errorDescription="We couldn’t delete this skill. Try again."
            destructive
            pending={remove.isPending}
            error={remove.error}
            onRestoreFocus={restoreFocus}
            onConfirm={() =>
              remove.mutate(dialog.skill.id, {
                onSuccess: () => {
                  toast.success("Skill deleted.");
                  close();
                },
              })
            }
            onClose={() => {
              close();
              remove.reset();
            }}
          />
        );
      case undefined:
        return null;
    }
  }
  return (
    <div ref={container} tabIndex={-1}>
      {section === "skills" ? (
        <Tabs
          value={view}
          onValueChange={(value) => {
            if (value === "installed" || value === "discover" || value === "updates")
              setView(value);
          }}
        >
          <div className="border-b pb-1">
            <TabsList variant="line" aria-label="Skills views">
              <TabsTrigger value="installed">Installed</TabsTrigger>
              <TabsTrigger value="discover">Browse skills</TabsTrigger>
              <TabsTrigger value="updates">Updates</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value={view}>
            <div className="grid min-w-0 gap-8 pt-6">
              {view === "installed" && (
                <ConfigurationStatus
                  available={available}
                  homeDeviceName={homeDevice?.name}
                  section={section}
                  pending={configuration.isPending}
                  error={configuration.error}
                  onRetry={() => void configuration.refetch()}
                />
              )}
              <CatalogSkills
                agentId={agentId}
                harness={harness}
                available={available}
                packages={packages}
                view={view}
                onBrowse={() => setView("discover")}
              />
              {view === "installed" && !!configuration.data && (
                <section className="grid min-w-0 gap-4" aria-label="Custom skills">
                  <GroupTitle
                    title="Custom skills"
                    description="Written by you, for this agent."
                    actions={
                      <>
                        <IconAction
                          label="Read the agent’s files again"
                          type="button"
                          disabled={!available || fetching}
                          onClick={() => void configuration.refetch()}
                        >
                          <RefreshCw className={fetching ? "motion-safe:animate-spin" : ""} />
                        </IconAction>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!available || fetching}
                          onClick={() => open({ kind: "editSkill" })}
                        >
                          <Plus /> New skill
                        </Button>
                      </>
                    }
                  />
                  {(skills.length > 5 || !!query.trim()) && (
                    <ConfigurationSearch
                      label="custom skills"
                      count={skills.length}
                      value={query}
                      onChange={setQuery}
                    />
                  )}
                  <ConfigurationList label="Custom skills">
                    {shown.length ? (
                      shown.map((item) => {
                        const name = openingName(item);
                        return (
                          <CatalogRow
                            key={item.id}
                            name={name}
                            mono
                            detail={item.description}
                            actions={
                              <RowActions label={`Actions for ${name}`}>
                                <RowAction
                                  label={`Edit ${name}`}
                                  disabled={remove.isPending}
                                  onClick={() => open({ kind: "editSkill", id: item.id })}
                                >
                                  <Pencil />
                                </RowAction>
                                <RowAction
                                  label={`Delete ${name}`}
                                  destructive
                                  disabled={remove.isPending}
                                  onClick={() =>
                                    open({ kind: "deleteSkill", skill: { id: item.id, name } })
                                  }
                                >
                                  <Trash2 />
                                </RowAction>
                              </RowActions>
                            }
                          />
                        );
                      })
                    ) : (
                      <li className="px-3 py-2.5 text-sm text-muted-foreground">
                        {query.trim() ? "No skills match." : "No custom skills yet."}
                      </li>
                    )}
                  </ConfigurationList>
                </section>
              )}
              {view === "installed" && (managedSkills.length > 0 || available) && (
                <BuiltInGroup
                  title="Substrate skills"
                  description="Included with Substrate. Updated with the app."
                  count={managedSkills.length}
                  noun="skill"
                >
                  <div className="grid gap-4">
                    <ConfigurationList label="Substrate skills">
                      {managedSkills.map((skill) => (
                        <CatalogRow
                          key={skill.id}
                          name={skill.name}
                          detail={skill.description}
                          mono
                        />
                      ))}
                    </ConfigurationList>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!available || reset.isPending}
                        onClick={() => open({ kind: "reset" })}
                      >
                        <RotateCcw />
                        Reset defaults
                      </Button>
                    </div>
                  </div>
                </BuiltInGroup>
              )}
            </div>
          </TabsContent>
        </Tabs>
      ) : (
        <McpConnections agentId={agentId} homeDevice={homeDevice} />
      )}
      {dialogs()}
    </div>
  );
}
