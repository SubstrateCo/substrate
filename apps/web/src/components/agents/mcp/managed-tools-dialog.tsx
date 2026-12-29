import {
  maxManagedTools,
  type ManagedConnection,
  type UpdateManagedConnectionTools,
} from "@substrate/contracts/mcp-connections";

import { useId, useState } from "react";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FilterBar } from "@/components/filters/filter-bar";
import type { FilterField, FilterValue } from "@/components/filters/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ListChecks, RefreshCw } from "lucide-react";

const filterFields: FilterField<"approval">[] = [
  {
    id: "approval",
    label: "Access",
    icon: ListChecks,
    kind: "option",
    options: [
      { value: "selected", label: "Selected" },
      { value: "unselected", label: "Not selected" },
    ],
  },
];

export function ManagedToolsDialog(props: {
  connection: ManagedConnection;
  tools: string[];
  descriptions: Record<string, string>;
  revision: number;
  hasAssignedAgents: boolean;
  pending: boolean;
  error: Error | null;
  discoveryError?: Error | null;
  discovering?: boolean;
  onClose: () => void;
  onSave: (input: UpdateManagedConnectionTools) => void;
  onDiscover: () => void;
}) {
  const { connection, tools, descriptions } = props;
  const label = connection.googleAccount ? "Tools" : "Read tools";
  const id = useId();
  const available = new Set(tools);
  const [choices, setSelected] = useState(() =>
    connection.tools.filter((tool) => available.has(tool)),
  );
  const selected = choices.filter((tool) => available.has(tool));
  const selectedTools = new Set(selected);
  const [confirm, setConfirm] = useState(false);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<FilterValue<"approval">>({});
  const needle = search.toLowerCase();
  const visible = tools.filter((tool) => {
    if (!`${tool} ${descriptions[tool] ?? ""}`.toLowerCase().includes(needle)) return false;
    const clause = filters.approval;
    if (!clause?.values.length) return true;
    const matches = clause.values.includes(selectedTools.has(tool) ? "selected" : "unselected");
    return clause.operator === "is not" ? !matches : matches;
  });
  const approved = new Set(connection.tools);
  const added = selected.filter((tool) => !approved.has(tool));
  const save = (confirmExpansion: boolean) =>
    props.onSave({ revision: props.revision, tools: selected, confirmExpansion });

  if (confirm) {
    return (
      <ConfirmDialog
        title={
          props.hasAssignedAgents ? "Expand access for all attached agents?" : "Allow these tools?"
        }
        description={`${added.length} new ${added.length === 1 ? "tool" : "tools"} on ${connection.googleAccount?.email ?? connection.name}`}
        confirmLabel="Allow tools"
        pending={props.pending}
        error={
          props.error
            ? actionErrorMessage(props.error, "Couldn't approve tools. Try again.")
            : undefined
        }
        onClose={() => setConfirm(false)}
        onConfirm={() => save(true)}
      >
        <ul className="grid min-w-0 gap-2 wrap-anywhere">
          {added.map((tool) => (
            <li key={tool}>{tool}</li>
          ))}
        </ul>
      </ConfirmDialog>
    );
  }

  return (
    <FormDialog
      title={`${label} on ${connection.googleAccount?.email ?? connection.name}`}
      description={
        tools.length > maxManagedTools ? `Select up to ${maxManagedTools} tools.` : undefined
      }
      saveLabel="Save"
      pending={props.pending}
      error={
        props.error ??
        (props.discoveryError
          ? `Couldn’t refresh ${label.toLowerCase()}. Showing the last discovered tools. Discover again to retry.`
          : null)
      }
      disabled={props.discovering}
      status={`${selected.length} of ${tools.length} selected`}
      onClose={props.onClose}
      onSubmit={() => {
        if (added.length && (props.hasAssignedAgents || connection.googleAccount)) setConfirm(true);
        else save(false);
      }}
    >
      <div className="mt-1 flex w-full min-w-0">
        <Input
          type="search"
          aria-label="Search tools"
          placeholder="Search tools"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <FilterBar fields={filterFields} value={filters} onValueChange={setFilters} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={
            visible.every((tool) => selectedTools.has(tool)) ||
            new Set([...selected, ...visible]).size > maxManagedTools
          }
          onClick={() => setSelected((current) => [...new Set([...current, ...visible])])}
        >
          {visible.length === tools.length ? "Select all" : "Select shown"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={selected.length === 0}
          onClick={() => setSelected([])}
        >
          Clear selection
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={props.discovering}
          onClick={props.onDiscover}
        >
          <RefreshCw /> Discover again
        </Button>
      </div>
      {visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tools.length === 0
            ? `No available ${label.toLowerCase()}.`
            : "No tools match these filters."}
        </p>
      ) : (
        <ul
          aria-label={label}
          className="grid max-h-96 min-w-0 scroll-py-1 gap-4 overflow-y-auto overscroll-contain p-1 [@media(max-height:580px)]:max-h-24 [@media(max-height:760px)]:max-h-48"
        >
          {visible.map((tool, index) => {
            const isSelected = selectedTools.has(tool);
            return (
              <li key={tool} className="min-w-0">
                <Field orientation="horizontal">
                  <Checkbox
                    id={`${id}-${index}`}
                    checked={isSelected}
                    disabled={selected.length >= maxManagedTools && !isSelected}
                    onCheckedChange={(checked) =>
                      setSelected((current) =>
                        checked === true
                          ? [...current, tool]
                          : current.filter((name) => name !== tool),
                      )
                    }
                  />
                  <FieldContent>
                    <FieldLabel htmlFor={`${id}-${index}`}>
                      <span className="wrap-anywhere">{tool}</span>
                    </FieldLabel>
                    {descriptions[tool] && (
                      <FieldDescription>
                        <span className="wrap-anywhere">{descriptions[tool]}</span>
                      </FieldDescription>
                    )}
                  </FieldContent>
                </Field>
              </li>
            );
          })}
        </ul>
      )}
      {connection.tools.some((tool) => !available.has(tool)) && (
        <p className="text-sm text-muted-foreground">
          Previously approved tools that are no longer available will be removed when you save.
        </p>
      )}
    </FormDialog>
  );
}
