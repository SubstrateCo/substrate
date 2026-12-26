import type { UpdateTable } from "@substrate/contracts/tables/input";

import { useState } from "react";

import type { TableDetail } from "./types";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Plus, X } from "lucide-react";

type TableMetadata = Pick<UpdateTable, "name" | "description" | "aliases" | "terms">;

export function TableDetailsForm({
  table,
  canEdit,
  pending,
  error,
  onSave,
  onClose,
}: {
  table: TableDetail["table"];
  canEdit: boolean;
  pending: boolean;
  error: Error | null;
  onSave: (version: number, change: TableMetadata) => Promise<void>;
  onClose: () => void;
}) {
  const initialDraft = () => ({
    version: table.schemaVersion,
    name: table.name,
    description: table.description,
    aliases: table.aliases.join("\n"),
    terms: table.terms.map((term) => ({ ...term, key: crypto.randomUUID() })),
  });
  const [draft, setDraft] = useState(initialDraft);
  const stale = draft.version !== table.schemaVersion;
  if (!canEdit)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Table details</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="grid gap-4">
              <p className="text-sm font-medium">{table.name}</p>
              <p className="text-sm whitespace-pre-wrap text-muted-foreground">
                {table.description || "No description."}
              </p>
              {Boolean(table.aliases.length) && (
                <p className="text-sm text-muted-foreground">
                  Also known as: {table.aliases.join(", ")}
                </p>
              )}
              {Boolean(table.terms.length) && (
                <dl className="grid gap-2">
                  {table.terms.map((term) => (
                    <div key={term.name}>
                      <dt className="text-sm font-medium">{term.name}</dt>
                      <dd className="text-sm whitespace-pre-wrap text-muted-foreground">
                        {term.definition}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    );
  return (
    <FormDialog
      title="Table details"
      saveLabel="Save"
      nativeValidation
      pending={pending}
      disabled={stale}
      error={error}
      onClose={onClose}
      onSubmit={async () => {
        if (stale) return;
        try {
          await onSave(draft.version, {
            name: draft.name.trim(),
            description: draft.description.trim(),
            aliases: draft.aliases
              .split("\n")
              .map((alias) => alias.trim())
              .filter(Boolean),
            terms: draft.terms.map(({ name, definition }) => ({
              name: name.trim(),
              definition: definition.trim(),
            })),
          });
          onClose();
        } catch {}
      }}
    >
      <div className="grid gap-4">
        <NativeField
          id="table-details-name"
          label="Table name"
          required
          missingMessage="Enter a table name."
          maxLength={200}
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <NativeField
          id="table-description"
          label="Description"
          multiline
          maxLength={2000}
          value={draft.description}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })}
        />
        <NativeField
          id="table-aliases"
          label="Aliases, one per line"
          multiline
          value={draft.aliases}
          onChange={(event) => setDraft({ ...draft, aliases: event.target.value })}
        />
        <FieldSet>
          <FieldLegend>Terms</FieldLegend>
          {draft.terms.map((term, index) => (
            <div key={term.key} className="grid gap-2">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <NativeField
                    id={`table-term-${term.key}`}
                    label={`Term ${index + 1}`}
                    maxLength={100}
                    required
                    missingMessage="Enter a term."
                    value={term.name}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        terms: draft.terms.map((item) =>
                          item.key === term.key ? { ...item, name: event.target.value } : item,
                        ),
                      })
                    }
                  />
                </div>
                <IconAction
                  label={`Remove term ${index + 1}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      terms: draft.terms.filter((item) => item.key !== term.key),
                    })
                  }
                >
                  <X aria-hidden="true" />
                </IconAction>
              </div>
              <NativeField
                id={`table-term-definition-${term.key}`}
                label={`Definition ${index + 1}`}
                multiline
                maxLength={2000}
                value={term.definition}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    terms: draft.terms.map((item) =>
                      item.key === term.key ? { ...item, definition: event.target.value } : item,
                    ),
                  })
                }
              />
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={draft.terms.length >= 100}
            onClick={() =>
              setDraft({
                ...draft,
                terms: [...draft.terms, { key: crypto.randomUUID(), name: "", definition: "" }],
              })
            }
          >
            <Plus aria-hidden="true" />
            Add term
          </Button>
        </FieldSet>
        {stale && (
          <div className="grid gap-2">
            <p role="alert" className="text-sm text-muted-foreground">
              This table changed. Your draft has not been saved.
            </p>
            <Button type="button" variant="outline" onClick={() => setDraft(initialDraft())}>
              Discard draft and load latest
            </Button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
