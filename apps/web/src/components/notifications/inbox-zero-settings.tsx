import type { InboxConfig, InboxSource } from "@substrate/contracts/inbox-zero";

import { useId, useRef, useState } from "react";

import { addInboxSource, inboxSourceErrors, moveInboxSource } from "./inbox-zero-settings-model";
import { InboxChannelPicker, InboxProjectPicker } from "./inbox-zero-settings-pickers";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { RowAction, RowActions } from "@/components/layout/actions/row-actions";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Switch } from "@/components/ui/switch";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { Equal } from "effect";
import { ArrowDown, ArrowUp, Hash, ListTodo, Pencil, Plus, Settings, Trash2 } from "lucide-react";

function SourceEditor({
  source,
  onChange,
  submitted,
}: {
  source: InboxSource;
  onChange: (source: InboxSource) => void;
  submitted: boolean;
}) {
  const id = useId();
  const errors = inboxSourceErrors(source);
  const tasksEnabled = useOrganizationApps().enabled("tasks");
  const nameError = submitted ? errors.name : undefined;
  return (
    <>
      <Field data-invalid={!!nameError}>
        <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
        <Input
          id={`${id}-name`}
          value={source.name}
          maxLength={80}
          placeholder="For example, My open tasks"
          autoFocus
          aria-invalid={!!nameError}
          aria-describedby={nameError ? `${id}-name-error` : undefined}
          onChange={(event) => onChange({ ...source, name: event.target.value })}
        />
        {nameError && <FieldError id={`${id}-name-error`}>{nameError}</FieldError>}
      </Field>
      <FieldSet>
        <FieldLegend>Source type</FieldLegend>
        {tasksEnabled && (
          <SegmentedControl
            aria-label="Source type"
            value={source.kind}
            options={[
              { value: "tasks", label: "My tasks" },
              { value: "channel", label: "Channel" },
            ]}
            onValueChange={(kind) =>
              onChange(
                kind === "tasks"
                  ? {
                      id: source.id,
                      name: source.name,
                      enabled: source.enabled,
                      kind,
                      projectId: null,
                    }
                  : {
                      id: source.id,
                      name: source.name,
                      enabled: source.enabled,
                      kind,
                      conversationId: "",
                    },
              )
            }
          />
        )}
        <p className="text-sm text-muted-foreground">
          {source.kind === "tasks"
            ? "Open tasks assigned to you, across all projects or one project."
            : "Unsettled threads in a channel hosted by this workspace."}
        </p>
        {source.kind === "tasks" ? (
          <InboxProjectPicker
            value={source.projectId}
            onChange={(projectId) => onChange({ ...source, projectId })}
          />
        ) : (
          <InboxChannelPicker
            value={source.conversationId}
            error={submitted ? errors.conversation : undefined}
            onChange={(conversationId) => onChange({ ...source, conversationId })}
          />
        )}
      </FieldSet>
    </>
  );
}

function SettingsDialog({
  config,
  onSave,
  onClose,
}: {
  config: InboxConfig;
  onSave: (config: InboxConfig) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(config);
  const tasksEnabled = useOrganizationApps().enabled("tasks");
  const [editor, setEditor] = useState<InboxSource | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [remove, setRemove] = useState<InboxSource | null>(null);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = !Equal.equals(config, draft);
  const editing = editor && draft.sources.some((source) => source.id === editor.id);
  let title = "Configure Inbox Zero";
  let saveLabel = "Save";
  if (editor) {
    title = editing ? "Edit source" : "New source";
    saveLabel = editing ? "Save source" : "Create source";
  }
  const changeSources = (sources: InboxSource[]) => {
    setDraft({ ...draft, sources });
    setError(null);
  };
  const close = () => {
    if (saving.current) return;
    if (editor) {
      setEditor(null);
      setSubmitted(false);
      setError(null);
      return;
    }
    if (dirty) setDiscard(true);
    else onClose();
  };
  const submit = async () => {
    if (editor) {
      setSubmitted(true);
      const errors = inboxSourceErrors(editor, draft.sources);
      if (errors.name || errors.conversation || errors.scope) {
        setError(errors.scope ?? null);
        return;
      }
      const source = { ...editor, name: editor.name.trim() };
      changeSources(
        editing
          ? draft.sources.map((item) => (item.id === source.id ? source : item))
          : addInboxSource(draft.sources, source),
      );
      setEditor(null);
      setSubmitted(false);
      return;
    }
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError(null);
    try {
      await onSave(draft);
      onClose();
    } catch {
      setError("Couldn’t save Inbox Zero settings. Your changes are still here. Try again.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  };
  return (
    <>
      <FormDialog
        title={title}
        description={
          editor
            ? "Give this source a name and choose the work to include."
            : "Each item appears under the first enabled source it matches."
        }
        saveLabel={saveLabel}
        size="lg"
        pending={pending}
        disabled={!editor && !dirty}
        error={error}
        onSubmit={submit}
        onClose={close}
      >
        {editor ? (
          <SourceEditor
            source={editor}
            onChange={(source) => {
              setEditor(source);
              setError(null);
            }}
            submitted={submitted}
          />
        ) : (
          <>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`${id}-default`}>Open Inbox Zero by default</FieldLabel>
                <FieldDescription>Start here when you open Inbox.</FieldDescription>
              </FieldContent>
              <Switch
                id={`${id}-default`}
                checked={draft.defaultView}
                onCheckedChange={(defaultView) => {
                  setDraft({ ...draft, defaultView });
                  setError(null);
                }}
              />
            </Field>
            <FieldSet>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLegend>Sources ({draft.sources.length})</FieldLegend>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={draft.sources.length >= 50}
                  onClick={() => {
                    setEditor({
                      id: crypto.randomUUID(),
                      name: "",
                      enabled: true,
                      ...(tasksEnabled
                        ? ({ kind: "tasks", projectId: null } as const)
                        : ({ kind: "channel", conversationId: "" } as const)),
                    });
                    setSubmitted(false);
                  }}
                >
                  <Plus aria-hidden="true" />
                  New source
                </Button>
              </div>
              {!draft.sources.length && (
                <p className="text-sm text-muted-foreground">
                  No sources yet. Add your tasks or a channel to get started.
                </p>
              )}
              <ol aria-label="Inbox Zero sources" className="grid min-w-0 gap-2">
                {draft.sources.map((source, index) => {
                  const Icon = source.kind === "tasks" ? ListTodo : Hash;
                  let description = "Channel · Unsettled threads";
                  if (source.kind === "tasks")
                    description = source.projectId
                      ? "My tasks · One project"
                      : "My tasks · All projects";
                  return (
                    <Item asChild size="xs" key={source.id} wrap="never">
                      <li className="group/row">
                        <ItemMedia>
                          <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                        </ItemMedia>
                        <ItemContent>
                          <ItemTitle>
                            <span className="truncate">{source.name}</span>
                          </ItemTitle>
                          <ItemDescription>
                            {description}
                            {!source.enabled && " · Disabled"}
                          </ItemDescription>
                          <ItemActions>
                            <RowActions label={`Actions for ${source.name}`} alwaysVisible>
                              <RowAction
                                label={`Move ${source.name} up`}
                                disabled={index === 0}
                                onClick={() =>
                                  changeSources(moveInboxSource(draft.sources, source.id, -1))
                                }
                              >
                                <ArrowUp aria-hidden="true" />
                              </RowAction>
                              <RowAction
                                label={`Move ${source.name} down`}
                                disabled={index === draft.sources.length - 1}
                                onClick={() =>
                                  changeSources(moveInboxSource(draft.sources, source.id, 1))
                                }
                              >
                                <ArrowDown aria-hidden="true" />
                              </RowAction>
                              <RowAction
                                label={`Edit ${source.name}`}
                                onClick={() => {
                                  setEditor(source);
                                  setSubmitted(false);
                                }}
                              >
                                <Pencil aria-hidden="true" />
                              </RowAction>
                              <RowAction
                                label={`Remove ${source.name}`}
                                destructive
                                onClick={() => setRemove(source)}
                              >
                                <Trash2 aria-hidden="true" />
                              </RowAction>
                            </RowActions>
                          </ItemActions>
                        </ItemContent>
                        <ItemActions>
                          <Switch
                            aria-label={`Enable ${source.name}`}
                            checked={source.enabled}
                            onCheckedChange={(enabled) =>
                              changeSources(
                                draft.sources.map((item) =>
                                  item.id === source.id ? { ...item, enabled } : item,
                                ),
                              )
                            }
                          />
                        </ItemActions>
                      </li>
                    </Item>
                  );
                })}
              </ol>
            </FieldSet>
          </>
        )}
      </FormDialog>
      {remove && (
        <ConfirmDialog
          title={`Remove ${remove.name}?`}
          description="This only removes the source from Inbox Zero. Tasks and messages are not deleted."
          confirmLabel="Remove source"
          destructive
          onConfirm={() => {
            changeSources(draft.sources.filter((source) => source.id !== remove.id));
            setRemove(null);
          }}
          onClose={() => setRemove(null)}
        />
      )}
      {discard && (
        <ConfirmDialog
          title="Discard changes?"
          description="Your changes to Inbox Zero settings have not been saved."
          confirmLabel="Discard changes"
          destructive
          onConfirm={onClose}
          onClose={() => setDiscard(false)}
        />
      )}
    </>
  );
}

export function InboxZeroSettings({
  config,
  onSave,
}: {
  config: InboxConfig;
  onSave: (config: InboxConfig) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconAction label="Configure Inbox Zero" onClick={() => setOpen(true)}>
        <Settings aria-hidden="true" />
      </IconAction>
      {open && <SettingsDialog config={config} onSave={onSave} onClose={() => setOpen(false)} />}
    </>
  );
}
