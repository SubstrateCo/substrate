import { useState } from "react";

import { replaceNamed, type NamedAction, type NamedRule } from "./named-behavior";
import { ActionForm, RuleForm } from "./named-behavior-forms";
import type { TableDetail } from "./types";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTableWrites } from "@/queries/tables/mutations";
import { ListFilter, Pencil, Plus, Trash2, Zap } from "lucide-react";

type Editing =
  | { kind: "rule"; initial?: NamedRule; version: number }
  | { kind: "action"; initial?: NamedAction; version: number }
  | { kind: "deleteRule"; initial: NamedRule; version: number }
  | { kind: "deleteAction"; initial: NamedAction; version: number };

export function NamedBehaviorMenu({
  organizationId,
  detail,
}: {
  organizationId: string;
  detail: TableDetail;
}) {
  const { table } = detail;
  const [editing, setEditing] = useState<Editing>();
  const { mutation, updateSchema } = useTableWrites(organizationId, table.entityId, () => {});
  const open = (next: Editing) => {
    mutation.reset();
    setEditing(next);
  };
  const close = () => setEditing(undefined);
  const rules = table.rules;
  const actions = table.actions;
  const props = {
    detail,
    pending: mutation.isPending,
    error: mutation.error,
    onClose: close,
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            Rules and actions
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => open({ kind: "rule", version: table.schemaVersion })}>
            <Plus aria-hidden="true" />
            New rule
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open({ kind: "action", version: table.schemaVersion })}>
            <Plus aria-hidden="true" />
            New action
          </DropdownMenuItem>
          {rules.length > 0 && <DropdownMenuSeparator />}
          {rules.length > 0 && <DropdownMenuLabel>Rules</DropdownMenuLabel>}
          {rules.map((rule) => (
            <DropdownMenuSub key={rule.id}>
              <DropdownMenuSubTrigger>
                <ListFilter aria-hidden="true" />
                {rule.name}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  onSelect={() =>
                    open({ kind: "rule", initial: rule, version: table.schemaVersion })
                  }
                >
                  <Pencil aria-hidden="true" />
                  Edit rule
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={actions.some((action) => action.ruleId === rule.id)}
                  onSelect={() =>
                    open({ kind: "deleteRule", initial: rule, version: table.schemaVersion })
                  }
                >
                  <Trash2 aria-hidden="true" />
                  Delete rule
                </DropdownMenuItem>
                {actions.some((action) => action.ruleId === rule.id) && (
                  <DropdownMenuLabel>Used by an action</DropdownMenuLabel>
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
          {actions.length > 0 && <DropdownMenuSeparator />}
          {actions.length > 0 && <DropdownMenuLabel>Actions</DropdownMenuLabel>}
          {actions.map((action) => (
            <DropdownMenuSub key={action.id}>
              <DropdownMenuSubTrigger>
                <Zap aria-hidden="true" />
                {action.name}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem
                  onSelect={() =>
                    open({ kind: "action", initial: action, version: table.schemaVersion })
                  }
                >
                  <Pencil aria-hidden="true" />
                  Edit action
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() =>
                    open({ kind: "deleteAction", initial: action, version: table.schemaVersion })
                  }
                >
                  <Trash2 aria-hidden="true" />
                  Delete action
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {editing?.kind === "rule" && (
        <RuleForm
          {...props}
          initial={editing.initial}
          onSave={async (rule) => {
            await updateSchema(editing.version, { rules: replaceNamed(rules, rule) });
          }}
        />
      )}
      {editing?.kind === "action" && (
        <ActionForm
          {...props}
          initial={editing.initial}
          onSave={async (action) => {
            await updateSchema(editing.version, { actions: replaceNamed(actions, action) });
          }}
        />
      )}
      {(editing?.kind === "deleteRule" || editing?.kind === "deleteAction") && (
        <ConfirmDialog
          destructive
          title={`Delete ${editing.initial.name}?`}
          description="This removes the saved definition. Existing row values stay unchanged."
          confirmLabel={editing.kind === "deleteRule" ? "Delete rule" : "Delete action"}
          pending={mutation.isPending}
          error={mutation.error}
          onClose={close}
          onConfirm={() => {
            void updateSchema(
              editing.version,
              editing.kind === "deleteRule"
                ? { rules: rules.filter((rule) => rule.id !== editing.initial.id) }
                : { actions: actions.filter((action) => action.id !== editing.initial.id) },
            )
              .then(close)
              .catch(() => {});
          }}
        />
      )}
    </>
  );
}
