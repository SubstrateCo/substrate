import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";
import {
  crmDefaultsFormSchema,
  pipelineFormSchema,
  toStagesInput,
} from "@substrate/contracts/crm/forms";
import type { CrmWrite } from "@substrate/contracts/crm/input";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import type { getPipeline } from "@/api/crm/requests";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SelectField, SelectFieldLoading } from "@/components/forms/select-field";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsDetail,
  SettingsFooter,
  SettingsSection,
} from "@/components/layout/settings-section";
import { CrmResourceBoundary } from "@/components/records/record-resource-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useCrmMutation } from "@/queries/crm/mutations";
import { crmSettingsOptions, pipelineOptions } from "@/queries/crm/options";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";
import { ArrowDown, ArrowUp, Plus } from "lucide-react";

const currencyChoices = Intl.supportedValuesOf("currency").map((currency) => ({
  value: currency,
  label: currency,
}));

type Stage = Pick<Awaited<ReturnType<typeof getPipeline>>[number], "id" | "name" | "retired">;
type DraftStage = Extract<CrmWrite, { action: "configureStages" }>["stages"][number] & {
  key: string;
};

export function CrmSettings() {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(crmSettingsOptions(organizationId));
  const pipeline = useQuery(pipelineOptions(organizationId));
  const organization = useQuery(currentOrganizationQueryOptions(organizationId));
  const state = resourceState(query);
  const canEdit =
    !organization.error && organizationSettingsAccess(organization.data?.role).allowed;
  return (
    <PageBody width="reading">
      <SettingsPanel
        title="CRM settings"
        description="Manage your sales pipeline and defaults for new deals."
      >
        <div>
          <CrmResourceBoundary
            state={state}
            onRetry={() => void query.refetch()}
            loading={
              <div role="status" aria-label="Loading CRM settings">
                <DealDefaultsSection>
                  <SettingsDetail
                    title="Currency"
                    description="The starting currency for new deals."
                  >
                    <div className="max-w-56">
                      <SelectFieldLoading label="Default currency" />
                    </div>
                  </SettingsDetail>
                </DealDefaultsSection>
              </div>
            }
          >
            {(settings) => (
              <DealDefaultsForm saved={settings.defaultCurrency ?? ""} canEdit={canEdit} />
            )}
          </CrmResourceBoundary>
        </div>
        <CrmResourceBoundary
          state={resourceState(pipeline)}
          onRetry={() => void pipeline.refetch()}
          loading={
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
          }
        >
          {(stages) => <PipelineSettings stages={stages} canEdit={canEdit} />}
        </CrmResourceBoundary>
      </SettingsPanel>
    </PageBody>
  );
}

function DealDefaultsForm({ saved, canEdit }: { saved: string; canEdit: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useCrmMutation(organizationId);
  const form = useForm({
    defaultValues: { currency: saved },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: crmDefaultsFormSchema },
    onSubmit: ({ value }) =>
      mutation.mutate(
        { action: "updateSettings", organizationId, defaultCurrency: value.currency || null },
        { onSuccess: () => form.reset(value) },
      ),
  });
  return (
    <form.Subscribe selector={(state) => state.values.currency}>
      {(currency) => {
        const dirty = currency !== saved;
        return (
          <>
            <UnsavedChangesGuard
              dirty={dirty}
              name="CRM defaults"
              description="Your CRM defaults haven’t been saved."
            />
            <DealDefaultsSection
              footer={
                canEdit &&
                (dirty || mutation.isPending || mutation.error) && (
                  <SettingsFooter
                    dirty={dirty}
                    pending={mutation.isPending}
                    error={
                      mutation.error
                        ? actionErrorMessage(
                            mutation.error,
                            "Couldn’t save CRM defaults. Try again.",
                          )
                        : undefined
                    }
                    onDiscard={() => {
                      form.reset({ currency: saved });
                      mutation.reset();
                    }}
                    onSave={() => void form.handleSubmit()}
                  />
                )
              }
            >
              <SettingsDetail title="Currency" description="The starting currency for new deals.">
                <div className="grid min-w-0 gap-4">
                  <div className="max-w-56">
                    <form.Field name="currency">
                      {(field) => (
                        <SelectField
                          label="Default currency"
                          value={field.state.value}
                          onChange={(next) => field.handleChange(next)}
                          options={[{ value: "", label: "Not set" }, ...currencyChoices]}
                          disabled={!canEdit || mutation.isPending}
                        />
                      )}
                    </form.Field>
                  </div>
                  {!currency && (
                    <p className="text-sm text-muted-foreground">
                      No default set. Choose a currency when you add an amount to a deal.
                    </p>
                  )}
                  {!canEdit && (
                    <p className="text-sm text-muted-foreground">
                      Only workspace owners and admins can change CRM settings.
                    </p>
                  )}
                </div>
              </SettingsDetail>
            </DealDefaultsSection>
          </>
        );
      }}
    </form.Subscribe>
  );
}

function DealDefaultsSection({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
  return (
    <SettingsSection
      title="Deal defaults"
      description="Applies to new deals only. Existing deals stay unchanged."
    >
      <SettingsCard label="CRM defaults" footer={footer}>
        {children}
      </SettingsCard>
    </SettingsSection>
  );
}

function PipelineSettings({ stages, canEdit }: { stages: Stage[]; canEdit: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const saved: DraftStage[] = stages.flatMap((stage) =>
    stage.retired ? [] : [{ id: stage.id, name: stage.name, key: stage.id }],
  );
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
        const dirty =
          rows.length !== saved.length ||
          rows.some((row, index) => row.id !== saved[index]?.id || row.name !== saved[index]?.name);
        const invalidName = rows.some((stage) => !stage.name.trim());
        const saveError = mutation.error
          ? actionErrorMessage(
              mutation.error,
              "Couldn’t save the pipeline. Check the stage names and try again.",
            )
          : undefined;
        return (
          <>
            <UnsavedChangesGuard
              dirty={dirty}
              name="CRM pipeline"
              description="Your pipeline changes haven’t been saved."
            />
            <PipelineSection
              footer={
                canEdit &&
                (dirty || mutation.isPending || mutation.error) && (
                  <SettingsFooter
                    dirty={dirty}
                    pending={mutation.isPending}
                    error={invalidName ? "Enter a name for each stage." : saveError}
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
  number: ReactNode;
  control: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <li className="group/row flex min-w-0 items-center gap-2">
      <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">{number}</span>
      <div className="min-w-0 flex-1">{control}</div>
      {actions}
    </li>
  );
}

function PipelineSection({ children, footer }: { children: ReactNode; footer?: ReactNode }) {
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
