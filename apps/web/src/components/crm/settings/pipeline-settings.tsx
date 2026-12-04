import { pipelineFormSchema, toStagesInput } from "@substrate/contracts/crm/forms";
import type { CrmWrite } from "@substrate/contracts/crm/input";

import { useForm } from "@tanstack/react-form";

import type { getPipeline } from "@/api/crm/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import {
  SettingsCard,
  SettingsFooter,
  SettingsNote,
  SettingsSection,
} from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCrmMutation } from "@/queries/crm/mutations";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

type Stage = Pick<Awaited<ReturnType<typeof getPipeline>>[number], "id" | "name" | "retired">;
type DraftStage = Extract<CrmWrite, { action: "configureStages" }>["stages"][number] & {
  key: string;
};

function savedRows(stages: Stage[]): DraftStage[] {
  return stages.flatMap((stage) =>
    stage.retired ? [] : [{ id: stage.id, name: stage.name, key: stage.id }],
  );
}

function changed(rows: DraftStage[], saved: DraftStage[]) {
  return (
    rows.length !== saved.length ||
    rows.some((row, index) => row.id !== saved[index]?.id || row.name !== saved[index]?.name)
  );
}

export function PipelineSettings({ stages, canEdit }: { stages: Stage[]; canEdit: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const saved = savedRows(stages);
  const mutation = useCrmMutation(organizationId);
  const form = useForm({
    defaultValues: { stages: saved },
    validators: { onChange: pipelineFormSchema },
    onSubmit: ({ value }) =>
      mutation.mutate(
        { action: "configureStages", organizationId, stages: toStagesInput(value) },
        { onSuccess: () => form.reset(value) },
      ),
  });
  return (
    <form.Field name="stages">
      {(list) => {
        const rows = list.state.value;
        const dirty = changed(rows, saved);
        const invalidName = rows.some((stage) => !stage.name.trim());
        return (
          <>
            <UnsavedChangesGuard
              dirty={dirty}
              name="CRM pipeline"
              description="Your pipeline changes haven’t been saved."
            />
            <PipelineSection
              footer={
                canEdit && (
                  <SettingsFooter
                    dirty={dirty}
                    pending={mutation.isPending}
                    error={invalidName ? "Enter a name for each stage." : undefined}
                    onDiscard={() => {
                      form.reset({ stages: saved });
                      mutation.reset();
                    }}
                    onSave={() => {
                      if (!invalidName) void form.handleSubmit();
                    }}
                  />
                )
              }
            >
              <ol className="max-w-lg space-y-2">
                {rows.map((stage, index) => (
                  <PipelineStageRow
                    key={stage.key}
                    number={index + 1}
                    control={
                      <form.Field name={`stages[${index}].name`}>
                        {(field) => (
                          <Input
                            aria-label={`Stage ${index + 1} name`}
                            aria-invalid={!field.state.value.trim() || undefined}
                            value={field.state.value}
                            maxLength={100}
                            disabled={!canEdit || mutation.isPending}
                            onChange={(event) => field.handleChange(event.target.value)}
                          />
                        )}
                      </form.Field>
                    }
                    actions={
                      canEdit && (
                        <RowActions label={`Actions for ${stage.name}`}>
                          <RowAction
                            label={`Move ${stage.name} up`}
                            disabled={index === 0 || mutation.isPending}
                            onClick={() => list.moveValue(index, index - 1)}
                          >
                            <ArrowUp aria-hidden />
                          </RowAction>
                          <RowAction
                            label={`Move ${stage.name} down`}
                            disabled={index === rows.length - 1 || mutation.isPending}
                            onClick={() => list.moveValue(index, index + 1)}
                          >
                            <ArrowDown aria-hidden />
                          </RowAction>
                        </RowActions>
                      )
                    }
                  />
                ))}
              </ol>
              {canEdit && (
                <Button
                  className="justify-self-start"
                  variant="outline"
                  size="sm"
                  disabled={rows.length >= 20 || mutation.isPending}
                  onClick={() => list.pushValue({ key: crypto.randomUUID(), name: "New stage" })}
                >
                  <Plus aria-hidden />
                  Add stage
                </Button>
              )}
              {mutation.error && (
                <SettingsNote>
                  {actionErrorMessage(
                    mutation.error,
                    "Couldn’t save the pipeline. Check the stage names and try again.",
                  )}
                </SettingsNote>
              )}
            </PipelineSection>
          </>
        );
      }}
    </form.Field>
  );
}

function PipelineStageRow({
  number,
  control,
  actions,
}: {
  number: React.ReactNode;
  control: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <li className="group/row flex min-w-0 items-center gap-2">
      <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">{number}</span>
      <div className="min-w-0 flex-1">{control}</div>
      {actions}
    </li>
  );
}

function PipelineSection({
  children,
  footer,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <SettingsSection
      title="Pipeline"
      description="Arrange open stages in sales order. Renaming or reordering keeps deal history."
    >
      <SettingsCard label="CRM pipeline" footer={footer}>
        {children}
      </SettingsCard>
    </SettingsSection>
  );
}

export function PipelineSettingsLoading() {
  return (
    <div role="status" aria-label="Loading pipeline settings">
      <PipelineSection>
        <ol className="max-w-lg space-y-2" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <PipelineStageRow
              key={key}
              number={<SkeletonText width="1rem" />}
              control={<Skeleton className="h-9 flex-1" />}
            />
          ))}
        </ol>
      </PipelineSection>
    </div>
  );
}
