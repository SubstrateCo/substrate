import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useState } from "react";

import { FormDialog } from "@/components/feedback/form-dialog";
import { RecordPicker } from "@/components/records/record-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function FileNameDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record?: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(record?.name ?? "");
  return (
    <FormDialog
      title={record ? "Rename" : "New folder"}
      saveLabel={record ? "Save" : "Create folder"}
      description={null}
      pending={pending}
      error={error}
      disabled={!name.trim()}
      onClose={onClose}
      onSubmit={() => onSave(name.trim()).catch(() => {})}
    >
      <div className="grid gap-2">
        <Label htmlFor="file-name">Name</Label>
        <Input
          id="file-name"
          autoFocus
          maxLength={255}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
    </FormDialog>
  );
}
export function FileMoveDialog({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record: LibraryRecord;
  pending: boolean;
  error: Error | null;
  onSave: (parentFolderId: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [folder, setFolder] = useState("");
  return (
    <FormDialog
      title={`Move ${record.name}`}
      saveLabel="Move item"
      description="Choose a destination, or leave it empty for My files. This item and its contents will use the destination’s access. Moving to the root makes it private to you."
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={() => onSave(folder || null).catch(() => {})}
    >
      <RecordPicker
        kinds={["file_folder"]}
        label="Destination folder"
        editable
        excludeIds={[record.entityId]}
        value={folder}
        onChange={setFolder}
      />
    </FormDialog>
  );
}
