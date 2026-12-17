import type { ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { keepFocusOnPointerDown } from "@/components/feedback/dialogs/keep-focus";
import { Button } from "@/components/ui/button";

export function SettingsFooter({
  dirty,
  pending = false,
  error,
  form,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  pending?: boolean;
  error?: ReactNode;
  form?: string;
  onSave?: () => void;
  onDiscard: () => void;
}) {
  return (
    <footer className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <div className="mr-auto min-w-0 text-sm wrap-anywhere">
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : (
          <p role="status" className="text-muted-foreground">
            {dirty ? "Unsaved changes" : "All changes saved"}
          </p>
        )}
      </div>
      <div className="flex max-w-full min-w-0 flex-wrap gap-2">
        {dirty && (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onPointerDown={keepFocusOnPointerDown}
            onClick={onDiscard}
          >
            Discard
          </Button>
        )}
        <PendingButton
          type={onSave ? "button" : "submit"}
          form={form}
          pending={pending}
          disabled={!dirty}
          onClick={onSave}
        >
          Save
        </PendingButton>
      </div>
    </footer>
  );
}
