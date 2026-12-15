import { flagKey, type FlagChange } from "@substrate/contracts/feature-flags";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { writeFlag, type Definition } from "@/api/feature-flags";
import { useOperator } from "@/components/auth/operator-context";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { flagQueries } from "@/queries/operator/flags";

export type Edit =
  | { action: "create" }
  | { flag: Definition; action: "update" | "archive" | "restore" | "delete" }
  | {
      action: "override";
      flag: Definition;
      organizationId: string;
      userId: string | null;
      label: string;
      enabled: boolean | null;
      inherited: boolean;
    };

const titles = {
  create: "Create flag",
  update: "Edit flag",
  archive: "Archive flag",
  restore: "Restore flag",
  delete: "Delete permanently",
  override: "Set override",
};

export function ChangeDialog({
  edit,
  close,
  saved,
}: {
  edit: Edit;
  close: () => void;
  saved: (key: string) => void;
}) {
  const client = useQueryClient();
  const operator = useOperator();
  const flag = edit.action === "create" ? undefined : edit.flag;
  const [key, setKey] = useState(flag?.key ?? "");
  const [name, setName] = useState(flag?.name ?? "");
  const [description, setDescription] = useState(flag?.description ?? "");
  const [value, setValue] = useState(
    edit.action === "override" ? String(edit.enabled) : String(flag?.defaultEnabled ?? false),
  );
  const [reason, setReason] = useState("");
  const defining = edit.action === "create" || edit.action === "update";
  const mutation = useMutation({
    mutationFn: (change: FlagChange) =>
      writeFlag(key, { change, reason, expectedUserId: operator.user.id }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: flagQueries(operator.user.id) });
      saved(key);
    },
  });
  function submit() {
    if (edit.action === "override") {
      mutation.mutate({
        action: "override",
        organizationId: edit.organizationId,
        userId: edit.userId,
        enabled: value === "null" ? null : value === "true",
      });
    } else if (edit.action === "create" || edit.action === "update") {
      mutation.mutate({ action: edit.action, name, description, defaultEnabled: value === "true" });
    } else mutation.mutate({ action: edit.action });
  }
  let text = "The default applies to all organizations without an override.";
  if (edit.action === "override") text = `${key} · ${edit.label}`;
  if (edit.action === "delete")
    text = `Delete ${key} and all its overrides? This cannot be undone.`;
  if (edit.action === "archive") text = `Turn off ${key} for everyone. Overrides are kept.`;
  if (edit.action === "restore") text = `Restore ${key} with its saved default and overrides.`;
  return (
    <ConfirmDialog
      title={titles[edit.action]}
      description={text}
      destructive={edit.action === "delete" || edit.action === "archive"}
      pending={mutation.isPending}
      error={mutation.error}
      onClose={close}
      onConfirm={submit}
      confirmDisabled={
        !reason.trim() ||
        !flagKey.safeParse(key).success ||
        (defining && !name.trim()) ||
        (edit.action === "override" && value === String(edit.enabled))
      }
      confirmLabel={defining || edit.action === "override" ? "Save" : titles[edit.action]}
    >
      <div className="space-y-4">
        {defining && (
          <>
            <Field>
              <FieldLabel htmlFor="flag-name">Name</FieldLabel>
              <Input
                id="flag-name"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="flag-key">Key</FieldLabel>
              <Input
                id="flag-key"
                placeholder="tasks.timeline"
                disabled={!!flag}
                maxLength={100}
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              {!flag && (
                <FieldDescription>
                  Start with a lowercase letter. Separate words with dots, hyphens or underscores.
                  Keys cannot change.
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="flag-description">Description</FieldLabel>
              <Textarea
                id="flag-description"
                maxLength={1000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
          </>
        )}
        {(defining || edit.action === "override") && (
          <Field>
            <span id="flag-value">{defining ? "Default" : "Override"}</span>
            <div role="group" aria-labelledby="flag-value" className="flex flex-wrap gap-2">
              {[
                ...(edit.action === "override"
                  ? [["null", `Inherit (${edit.inherited ? "on" : "off"})`] as const]
                  : []),
                ["true", "Enabled"] as const,
                ["false", "Disabled"] as const,
              ].map(([option, label]) => (
                <Button
                  key={option}
                  type="button"
                  variant={value === option ? "default" : "outline"}
                  aria-pressed={value === option}
                  onClick={() => setValue(option)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {edit.action === "override" && edit.enabled !== null && (
              <FieldDescription>Choose Inherit to remove this override.</FieldDescription>
            )}
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="flag-reason">Reason for change</FieldLabel>
          <Input
            id="flag-reason"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
    </ConfirmDialog>
  );
}
