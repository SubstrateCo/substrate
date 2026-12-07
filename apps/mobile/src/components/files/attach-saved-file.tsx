import { useInfiniteQuery } from "@tanstack/react-query";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { filesQueries, useFilesWrite } from "@/features/files/queries";
import { useDebounced } from "@/features/records/ui/layout";
import { ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import type { QueryScope } from "@/queries/keys";
import { FolderOpen } from "lucide-react-native";

/**
 * "Choose from Files" for a record's attachments section: pick a saved file, review what sharing
 * it means, then attach it. The original stays in its folder.
 */
export function AttachSavedFile({
  scope,
  recordId,
  disabled,
}: {
  scope: QueryScope;
  recordId: string;
  disabled?: boolean;
}) {
  const write = useFilesWrite(scope);
  const [step, setStep] = useState<"closed" | "choose" | "confirm">("closed");
  const [file, setFile] = useState<{ id: string; label: string } | null>(null);
  const chosen = useRef<{ id: string; label: string } | null>(null);
  const [search, setSearch] = useState("");
  const query = useDebounced(search.trim());
  const files = useInfiniteQuery({
    ...filesQueries.list(scope, { view: "all", query, kind: "file" }),
    enabled: step === "choose",
  });
  const choices = (files.data?.pages.flatMap((page) => page.items) ?? []).map((item) => ({
    value: item.entityId,
    label: item.name,
  }));
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        disabled={disabled}
        accessibilityLabel="Choose from Files"
        onPress={() => {
          write.attach.reset();
          chosen.current = null;
          setFile(null);
          setSearch("");
          setStep("choose");
        }}
      >
        <Icon as={FolderOpen} className="size-4 text-muted-foreground" />
      </Button>
      {step === "choose" ? (
        <PickerSheet
          title="Choose from Files"
          searchable
          search={search}
          onSearch={setSearch}
          loading={files.isFetching}
          choices={choices}
          value={file?.id ?? null}
          onSelect={(id) => {
            const choice = choices.find((item) => item.value === id);
            chosen.current = choice ? { id, label: choice.label } : null;
            setFile(chosen.current);
          }}
          // The sheet slides away first; then the review opens for the chosen file.
          onClose={() => setStep(chosen.current ? "confirm" : "closed")}
        />
      ) : null}
      {step === "confirm" && file ? (
        <ConfirmSheet
          title={`Attach ${file.label}?`}
          description="Everyone who can open this record will be able to download this file, even if they cannot open its folder. This does not share the rest of the folder."
          confirmLabel="Attach file"
          pending={write.attach.isPending}
          error={write.attach.error}
          onCancel={() => {
            chosen.current = null;
            setStep("choose");
          }}
          onConfirm={() =>
            write.attach.mutate(
              { recordId, fileRecordId: file.id },
              { onSuccess: () => setStep("closed") },
            )
          }
        />
      ) : null}
    </>
  );
}
