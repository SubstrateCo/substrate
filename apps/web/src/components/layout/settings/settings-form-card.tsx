import type { ComponentProps, ReactNode } from "react";

import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SettingsCard } from "@/components/layout/settings/settings-card";
import { SettingsFooter } from "@/components/layout/settings/settings-footer";

/**
 * A settings card bound to a dirty form: guards unsaved navigation, disables fields while
 * saving, and renders the save/discard footer whenever changes, pending work, or errors exist.
 */
export function SettingsFormCard({
  title,
  description,
  label,
  dirty,
  pending,
  error,
  canEdit = true,
  divided = true,
  formId,
  guardName,
  guardDescription,
  shouldBlock,
  onSubmit,
  onDiscard,
  children,
}: {
  title?: string;
  description?: ReactNode;
  label: string;
  dirty: boolean;
  pending: boolean;
  error?: ReactNode;
  canEdit?: boolean;
  divided?: boolean;
  /** When set, renders a detached `<form id>` so nested controls/dialogs stay outside the form. */
  formId?: string;
  guardName: string;
  guardDescription: string;
  shouldBlock: NonNullable<ComponentProps<typeof UnsavedChangesGuard>["shouldBlock"]>;
  onSubmit: () => void;
  onDiscard: () => void;
  children: ReactNode;
}) {
  const footer = canEdit && (dirty || pending || error) && (
    <SettingsFooter
      dirty={dirty}
      pending={pending}
      error={error}
      form={formId}
      onDiscard={onDiscard}
    />
  );
  const content = (
    <SettingsCard title={title} description={description} label={label} footer={footer}>
      <fieldset disabled={pending} className={divided ? "min-w-0 divide-y" : "grid min-w-0 gap-4"}>
        {children}
      </fieldset>
    </SettingsCard>
  );
  const handleSubmit: NonNullable<ComponentProps<"form">["onSubmit"]> = (event) => {
    event.preventDefault();
    if (!pending) onSubmit();
  };
  return (
    <>
      <UnsavedChangesGuard
        dirty={dirty}
        name={guardName}
        description={guardDescription}
        shouldBlock={shouldBlock}
      />
      {formId ? (
        <div className="min-w-0">
          <form id={formId} noValidate aria-label={label} onSubmit={handleSubmit} />
          {content}
        </div>
      ) : (
        <form noValidate aria-label={label} onSubmit={handleSubmit}>
          {content}
        </form>
      )}
    </>
  );
}
