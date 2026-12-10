import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { attachSavedFile } from "@/api/files/library";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { invalidateFileLibrary } from "@/queries/files/library";
import { FolderOpen } from "lucide-react";

export function AttachSavedFile({
  recordId,
  disabled,
  compact = false,
}: {
  recordId: string;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const [step, setStep] = useState<"closed" | "choose" | "confirm">("closed");
  const [file, setFile] = useState<{ id: string; label: string } | null>(null);
  const mutation = useMutation({
    mutationFn: (fileId: string) => attachSavedFile(organizationId, recordId, fileId),
    onSuccess: async (_result, fileId) => {
      await invalidateFileLibrary(client, organizationId, { recordIds: [recordId, fileId] });
      setStep("closed");
    },
  });
  return (
    <>
      <IconAction
        label="Choose from Files"
        size={compact ? "xs" : "icon-sm"}
        disabled={disabled}
        onClick={() => {
          mutation.reset();
          setFile(null);
          setStep("choose");
        }}
      >
        <FolderOpen aria-hidden="true" />
        {compact && "Choose from Files"}
      </IconAction>
      {step === "choose" && (
        <FormDialog
          title="Choose from Files"
          saveLabel="Review attachment"
          description="The original stays in its folder."
          pending={false}
          disabled={!file}
          onClose={() => setStep("closed")}
          onSubmit={() => setStep("confirm")}
        >
          <RecordPicker
            label="File"
            kinds={["file"]}
            value={file?.id ?? ""}
            onChange={(id, label) => setFile(id ? { id, label } : null)}
          />
        </FormDialog>
      )}
      {step === "confirm" && file && (
        <ConfirmDialog
          title={`Attach ${file.label}?`}
          confirmLabel="Attach file"
          description="Everyone who can open this record will be able to download this file, even if they cannot open its folder. This does not share the rest of the folder."
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setStep("choose")}
          onConfirm={() => mutation.mutate(file.id)}
        />
      )}
    </>
  );
}
