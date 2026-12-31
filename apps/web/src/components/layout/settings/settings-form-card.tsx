import type { ComponentProps, ReactNode } from "react";

import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SettingsCard } from "@/components/layout/settings/settings-card";
import { SettingsFooter } from "@/components/layout/settings/settings-footer";

/**
 * A settings card bound to a dirty form: guards unsaved navigation, disables fields while
 * saving, and renders the save/discard footer whenever changes, pending work, or errors exist.
 */
export function SettingsFormCard({
  label,
  dirty,
  pending,
  error,
  guardName,
  guardDescription,
  shouldBlock,
  onSubmit,
  onDiscard,
  children,
}: {
  label: string;
  dirty: boolean;
  pending: boolean;
  error?: ReactNode;
  guardName: string;
  guardDescription: string;
  shouldBlock: NonNullable<ComponentProps<typeof UnsavedChangesGuard>["shouldBlock"]>;
  onSubmit: () => void;
  onDiscard: () => void;
  children: ReactNode;
}) {
  const footer = (dirty || pending || error) && (
    <SettingsFooter dirty={dirty} pending={pending} error={error} onDiscard={onDiscard} />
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
      <form noValidate aria-label={label} onSubmit={handleSubmit}>
        <SettingsCard label={label} footer={footer}>
          <fieldset disabled={pending} className="min-w-0 divide-y">
            {children}
          </fieldset>
        </SettingsCard>
      </form>
    </>
  );
}
