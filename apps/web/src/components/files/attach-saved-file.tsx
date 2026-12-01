import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { attachSavedFile } from "@/api/files/library";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { FormDialog } from "@/components/feedback/form-dialog";
import { IconAction } from "@/components/feedback/icon-action";
import { RecordPicker } from "@/components/records/record-picker";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { queryKeys } from "@/queries/keys";
import { FolderOpen } from "lucide-react";

export function AttachSavedFile({ recordId, disabled }: { recordId: string; disabled?: boolean }) {
  const { organizationId } = useWorkspaceScope();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [fileId, setFileId] = useState("");
  const [name, setName] = useState("");
  const mutation = useMutation({
    mutationFn: () => attachSavedFile(organizationId, recordId, fileId),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.organization(organizationId) });
      setOpen(false);
      setConfirming(false);
    },
  });
  return (
    <>
      <IconAction
        label="Choose from Files"
        disabled={disabled}
        onClick={() => {
          mutation.reset();
          setFileId("");
          setOpen(true);
        }}
      >
        <FolderOpen aria-hidden="true" />
      </IconAction>
      {open && !confirming && (
        <FormDialog
          title="Choose from Files"
          saveLabel="Review attachment"
          description="Select a saved file to attach to this record. The original stays in its folder."
          pending={false}
          disabled={!fileId}
          onClose={() => setOpen(false)}
          onSubmit={() => setConfirming(true)}
        >
          <RecordPicker
            label="File"
            kinds={["file"]}
            value={fileId}
            onChange={(id, label) => {
              setFileId(id);
              setName(label);
            }}
          />
        </FormDialog>
      )}
      {open && confirming && (
        <ConfirmDialog
          title={`Attach ${name}?`}
          confirmLabel="Attach file"
          description="Everyone who can open this record will be able to download this file, even if they cannot open its folder. This does not share the rest of the folder."
          pending={mutation.isPending}
          error={mutation.error}
          onClose={() => setConfirming(false)}
          onConfirm={() => mutation.mutate()}
        />
      )}
    </>
  );
}
