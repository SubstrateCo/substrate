import { organizationSettingsAccess } from "@substrate/contracts/auth/settings-access";
import { crmDefaultsFormSchema } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { PipelineSettings, PipelineSettingsLoading } from "./pipeline-settings";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SelectField, SelectFieldLoading } from "@/components/forms/select-field";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsFooter,
  SettingsSection,
} from "@/components/layout/settings-section";
import { CrmResourceBoundary } from "@/components/records/record-resource-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useCrmMutation } from "@/queries/crm/mutations";
import { crmSettingsOptions, pipelineOptions } from "@/queries/crm/options";
import { currentOrganizationQueryOptions } from "@/queries/organizations/options";

const currencyChoices = Intl.supportedValuesOf("currency").map((currency) => ({
  value: currency,
  label: currency,
}));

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
                  <div className="max-w-56">
                    <SelectFieldLoading label="Default currency" />
                  </div>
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
          loading={<PipelineSettingsLoading />}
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
                canEdit && (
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
            </DealDefaultsSection>
          </>
        );
      }}
    </form.Subscribe>
  );
}

function DealDefaultsSection({
  children,
  footer,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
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
