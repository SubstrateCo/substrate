import { fileNameFormSchema } from "@substrate/contracts/files/forms";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { useInfiniteQuery } from "@tanstack/react-query";

import { useState } from "react";

import { filesQueries, useFilesWrite } from "@/features/files/queries";
import { newRequestId } from "@/features/records/format";
import { SelectField, TextField } from "@/features/records/ui/fields";
import { useDebounced } from "@/features/records/ui/layout";
import { ConfirmSheet, FormSheet } from "@/features/records/ui/sheet";
import type { QueryScope } from "@/queries/keys";

/** Names a new folder, or renames a file or folder, as the web's name dialog does. */
export function FileNameSheet({
  record,
  pending,
  error,
  onSave,
  onClose,
}: {
  record?: Pick<LibraryRecord, "name">;
  pending: boolean;
  error: unknown;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const initial = record?.name ?? "";
  const [name, setName] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const parsed = fileNameFormSchema.safeParse({ name });
  const fieldError = submitted && !parsed.success ? parsed.error.issues[0]?.message : null;
  return (
    <FormSheet
      title={record ? "Rename" : "New folder"}
      saveLabel={record ? "Save" : "Create folder"}
      dirty={name !== initial}
      pending={pending}
      canSave={!!name.trim()}
      error={error}
      onClose={onClose}
      onSave={() => {
        setSubmitted(true);
        if (parsed.success) onSave(parsed.data.name);
      }}
    >
      <TextField
        label="Name"
        value={name}
        onChange={setName}
        autoFocus
        maxLength={255}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        error={fieldError}
        onSubmitEditing={() => {
          setSubmitted(true);
          if (parsed.success) onSave(parsed.data.name);
        }}
      />
    </FormSheet>
  );
}

const root = "my-files";

/** Moves an item into another folder, or to My files. The item takes the destination's access. */
export function FileMoveSheet({
  scope,
  record,
  onClose,
}: {
  scope: QueryScope;
  record: LibraryRecord;
  onClose: () => void;
}) {
  const write = useFilesWrite(scope);
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const [folder, setFolder] = useState<{ id: string; label: string } | null>(null);
  const folders = useInfiniteQuery(
    filesQueries.list(scope, { view: "all", query: term, kind: "folder" }),
  );
  const options = (folders.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((item) => item.entityId !== record.entityId)
    .map((item) => ({ value: item.entityId, label: item.name }));
  const choices = [
    { value: root, label: "My files", description: "Private to you" },
    ...(folder && !options.some((option) => option.value === folder.id)
      ? [{ value: folder.id, label: folder.label }]
      : []),
    ...options,
  ];
  return (
    <FormSheet
      title={`Move ${record.name}`}
      description="Choose a destination, or leave it empty for My files. This item and its contents will use the destination’s access. Moving to the root makes it private to you."
      saveLabel="Move item"
      dirty={!!folder}
      pending={write.update.isPending}
      error={write.update.error}
      onClose={onClose}
      onSave={() =>
        write.update.mutate(
          {
            requestId: newRequestId(),
            recordId: record.entityId,
            parentFolderId: folder?.id ?? null,
            confirmAccessChange: true,
          },
          { onSuccess: onClose },
        )
      }
    >
      <SelectField
        label="Destination folder"
        value={folder?.id ?? root}
        choices={choices}
        searchable
        search={search}
        onSearch={setSearch}
        loading={folders.isFetching}
        onChange={(value) => {
          const choice = choices.find((item) => item.value === value);
          setFolder(value === root || !choice ? null : { id: value, label: choice.label });
        }}
      />
    </FormSheet>
  );
}

export function FileDeleteConfirm({
  scope,
  record,
  onClose,
  onDeleted,
}: {
  scope: QueryScope;
  record: Pick<LibraryRecord, "entityId" | "name">;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const write = useFilesWrite(scope);
  return (
    <ConfirmSheet
      title={`Delete ${record.name}?`}
      description="This removes the item from Files. Files already attached to other records remain there. Folders must be empty."
      confirmLabel="Delete item"
      destructive
      pending={write.remove.isPending}
      error={write.remove.error}
      onCancel={onClose}
      onConfirm={() =>
        write.remove.mutate(record.entityId, {
          onSuccess: () => {
            onClose();
            onDeleted?.();
          },
        })
      }
    />
  );
}
