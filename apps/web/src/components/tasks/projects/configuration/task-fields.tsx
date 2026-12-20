import type { VariantField } from "@substrate/contracts/objects/variants";
import type { ProjectTaskConfiguration, TaskField } from "@substrate/contracts/tasks/configuration";

import { useState } from "react";

import { orderedTaskFields } from "../../configured/field-order";
import { ConfigurationSelect } from "./configuration-select";
import { addTaskField, changeTaskFieldType, taskFieldHasDefaults } from "./field-draft";
import { AppTable, createAppColumnHelper } from "@/components/data-table";
import { Tag } from "@/components/feedback/badges/tag";
import { SettingsCard, SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { CheckSquare, Hash, Plus, Type } from "lucide-react";

type Props = {
  value: ProjectTaskConfiguration;
  onChange: (value: ProjectTaskConfiguration) => void;
};

const fieldTypes = [
  { id: "text", name: "Text" },
  { id: "number", name: "Number" },
  { id: "boolean", name: "Checkbox" },
];
const typeIcons = { text: Type, number: Hash, boolean: CheckSquare };
type TaskType = ProjectTaskConfiguration["catalog"]["variants"][number];
const column = createAppColumnHelper<TaskType>();

export function TaskFields({
  value,
  onChange,
  canManageFields,
  savedValue,
}: Props & { canManageFields: boolean; savedValue?: ProjectTaskConfiguration }) {
  const fields = orderedTaskFields(value.fields);
  const [initial, setInitial] = useState(value);
  const [selectedId, setSelectedId] = useState<string | undefined>(fields.at(0)?.id);
  const [search, setSearch] = useState("");
  const [removed, setRemoved] = useState(new Map<string, VariantField>());
  if (initial.revision !== value.revision) {
    setInitial(value);
    setRemoved(new Map<string, VariantField>());
  }
  if (value.catalog === savedValue?.catalog && removed.size)
    setRemoved(new Map<string, VariantField>());
  const saved = savedValue ?? initial;
  const selected = fields.find((field) => field.id === selectedId) ?? fields.at(0);
  const canEdit = value.canEdit;
  const change = (next: ProjectTaskConfiguration) => {
    if (canEdit) onChange(next);
  };
  const add = () => {
    if (!canManageFields || !canEdit) return;
    const field: TaskField = { id: crypto.randomUUID(), name: "New field", type: "text" };
    change(addTaskField(value, field));
    setSelectedId(field.id);
    setSearch("");
  };
  const visible = fields.filter((field) =>
    field.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <section aria-label="Custom fields">
      <div className="flex min-w-0 flex-col gap-6 lg:flex-row">
        <div className="min-w-0 shrink-0 border-b bg-sidebar p-3 text-sidebar-foreground lg:w-56 lg:border-r lg:border-b-0">
          <div className="sticky top-0 grid gap-3">
            <Input
              id="task-field-search"
              aria-label="Find a field"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search fields…"
            />
            {canManageFields && (
              <Button size="sm" disabled={!canEdit} onClick={add}>
                <Plus />
                New field
              </Button>
            )}
            <nav
              aria-label="Custom fields"
              className="grid max-h-64 gap-1 overflow-y-auto lg:max-h-96"
            >
              <ul className="flex min-w-0 flex-col gap-0.5">
                {visible.map((field) => {
                  const Icon = typeIcons[field.type];
                  return (
                    <li key={field.id} className="grid min-w-0">
                      <Button
                        variant="sidebar"
                        size="wrap"
                        aria-current={selected?.id === field.id ? "page" : undefined}
                        onClick={() => setSelectedId(field.id)}
                      >
                        <Icon aria-hidden="true" />
                        <span className="min-w-0 flex-1 text-left wrap-anywhere">
                          {field.name || "Unnamed field"}
                        </span>
                        <span className="sr-only">
                          {fieldTypes.find((type) => type.id === field.type)?.name}
                        </span>
                      </Button>
                    </li>
                  );
                })}
              </ul>
              {!!fields.length && !visible.length && (
                <p className="text-sm text-muted-foreground">No matching fields.</p>
              )}
            </nav>
          </div>
        </div>
        {selected ? (
          <FieldDetail
            value={value}
            onChange={change}
            field={selected}
            saved={saved}
            canManageFields={canManageFields}
            removed={removed}
            onRemember={(key, selection) => {
              const next = new Map(removed);
              if (selection) next.set(key, selection);
              else next.delete(key);
              setRemoved(next);
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">No custom fields yet.</p>
        )}
      </div>
    </section>
  );
}

function FieldDetail({
  value,
  onChange,
  field,
  saved,
  canManageFields,
  removed,
  onRemember,
}: Props & {
  field: TaskField;
  saved: ProjectTaskConfiguration;
  canManageFields: boolean;
  removed: Map<string, VariantField>;
  onRemember: (key: string, selection: VariantField | undefined) => void;
}) {
  const existing = saved.fields.some((item) => item.id === field.id);
  const hasDefaults =
    taskFieldHasDefaults(value, field.id) ||
    [...removed.entries()].some(
      ([key, item]) => key.startsWith(`${field.id}:`) && item.defaultValue !== undefined,
    );
  const canChangeType = canManageFields && value.canEdit && !existing && !hasDefaults;
  const savedAssignments = saved.catalog.variants.some((variant) =>
    variant.fields.some((selection) => selection.fieldId === field.id),
  );
  const set = (variantId: string, next: VariantField | undefined) => {
    onChange({
      ...value,
      catalog: {
        ...value.catalog,
        variants: value.catalog.variants.map((variant) =>
          variant.id !== variantId
            ? variant
            : {
                ...variant,
                fields: [
                  ...variant.fields.filter((item) => item.fieldId !== field.id),
                  ...(next ? [next] : []),
                ],
              },
        ),
      },
    });
  };
  const controls = (variant: TaskType) => {
    const selection = variant.fields.find((item) => item.fieldId === field.id);
    const savedType = saved.catalog.variants.find((item) => item.id === variant.id);
    const assigned = savedType?.fields.some((item) => item.fieldId === field.id);
    const id = `${field.id}-${variant.id}`;
    return {
      applies: (
        <div className="flex min-h-10 items-center">
          <Field orientation="horizontal">
            <Checkbox
              id={`${id}-applies`}
              checked={!!selection}
              disabled={!value.canEdit || assigned}
              aria-label={`Applies to ${variant.name}`}
              aria-describedby={assigned ? "saved-field-rules" : undefined}
              onCheckedChange={(checked) => {
                if (assigned || !value.canEdit) return;
                const key = `${field.id}:${variant.id}`;
                if (checked === true) {
                  const restored = removed.get(key) ?? { fieldId: field.id };
                  onRemember(key, undefined);
                  set(variant.id, restored);
                } else {
                  if (selection) onRemember(key, selection);
                  set(variant.id, undefined);
                }
              }}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-applies`}>{variant.name}</FieldLabel>
            </FieldContent>
            {variant.id === (value.catalog.defaultVariantId ?? value.catalog.variants[0]?.id) && (
              <Tag size="sm">Default</Tag>
            )}
          </Field>
        </div>
      ),
      required: (
        <Checkbox
          id={`${id}-required`}
          checked={!!selection?.required}
          disabled={!value.canEdit || !selection || !!savedType}
          aria-label={`Required for ${variant.name}`}
          aria-describedby={savedType ? "saved-field-rules" : undefined}
          onCheckedChange={(checked) => {
            if (selection && !savedType && value.canEdit)
              set(variant.id, { ...selection, required: checked === true });
          }}
        />
      ),
      defaultValue: selection ? (
        <fieldset disabled={!value.canEdit} aria-label={`Default for ${variant.name}`}>
          {field.type === "boolean" ? (
            <Select
              value={
                selection.defaultValue === undefined ? "unset" : String(selection.defaultValue)
              }
              onValueChange={(next) => {
                const { defaultValue: _default, ...rest } = selection;
                set(
                  variant.id,
                  next === "unset" ? rest : { ...rest, defaultValue: next === "true" },
                );
              }}
            >
              <SelectTrigger aria-label={`Default value for ${variant.name}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="unset">No default</SelectItem>
                <SelectItem value="true">Checked</SelectItem>
                <SelectItem value="false">Unchecked</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Input
              aria-label={`Default value for ${variant.name}`}
              type={field.type === "number" ? "number" : "text"}
              step={field.type === "number" ? "any" : undefined}
              placeholder="No default"
              value={selection.defaultValue === undefined ? "" : String(selection.defaultValue)}
              onChange={(event) => {
                const text = event.target.value;
                const { defaultValue: _default, ...rest } = selection;
                if (!text) return set(variant.id, rest);
                if (field.type === "number" && !Number.isFinite(event.target.valueAsNumber)) return;
                set(variant.id, {
                  ...rest,
                  defaultValue: field.type === "number" ? event.target.valueAsNumber : text,
                });
              }}
            />
          )}
        </fieldset>
      ) : (
        <span className="text-sm text-muted-foreground">Not applicable</span>
      ),
    };
  };
  const columns = column.columns([
    column.display({
      id: "type",
      header: "Applies to task type",
      meta: { width: "fill", controls: true },
      cell: ({ row }) => controls(row.original).applies,
    }),
    column.display({
      id: "required",
      header: "Required",
      meta: { width: "w-24", controls: true },
      cell: ({ row }) => controls(row.original).required,
    }),
    column.display({
      id: "default",
      header: "Default value",
      meta: { width: "w-56", controls: true },
      cell: ({ row }) => controls(row.original).defaultValue,
    }),
  ]);
  return (
    <section
      aria-label={`${field.name || "Unnamed field"} settings`}
      className="grid max-w-4xl min-w-0 flex-1 content-start gap-6"
    >
      <SettingsPanel title={field.name || "Unnamed field"}>
        <SettingsSection
          title="Definition"
          description={
            !canManageFields && value.canEdit
              ? "Only workspace owners and admins can create or rename custom fields."
              : undefined
          }
        >
          <SettingsCard>
            <div className="grid gap-2">
              <fieldset
                disabled={!canManageFields || !value.canEdit}
                className="flex min-w-0 flex-col gap-4 sm:flex-row"
              >
                <div className="min-w-0 flex-1">
                  <Field>
                    <FieldLabel htmlFor={`field-${field.id}`}>Field name</FieldLabel>
                    <Input
                      id={`field-${field.id}`}
                      value={field.name}
                      maxLength={200}
                      aria-invalid={!field.name.trim()}
                      aria-describedby={!field.name.trim() ? `field-${field.id}-error` : undefined}
                      onChange={(event) => {
                        if (!canManageFields || !value.canEdit) return;
                        onChange({
                          ...value,
                          fields: value.fields.map((item) =>
                            item.id === field.id ? { ...item, name: event.target.value } : item,
                          ),
                        });
                      }}
                    />
                    {!field.name.trim() && (
                      <FieldError id={`field-${field.id}-error`}>Enter a field name.</FieldError>
                    )}
                  </Field>
                </div>
                <div className="shrink-0 sm:w-48">
                  <fieldset disabled={existing || hasDefaults}>
                    <ConfigurationSelect
                      label="Field type"
                      value={field.type}
                      options={fieldTypes}
                      onChange={(type) => {
                        if (!canChangeType) return;
                        if (type === "text" || type === "number" || type === "boolean")
                          onChange(changeTaskFieldType(value, field.id, type));
                      }}
                    />
                  </fieldset>
                </div>
              </fieldset>
              {existing ? (
                <FieldDescription>Saved field types cannot change.</FieldDescription>
              ) : (
                hasDefaults && (
                  <FieldDescription>
                    Clear defaults before changing type. Re-enable unchecked task types to clear
                    their defaults too.
                  </FieldDescription>
                )
              )}
            </div>
          </SettingsCard>
        </SettingsSection>
        <SettingsSection title="Task type rules">
          <div className="grid min-w-0 gap-3">
            {!!saved.catalog.variants.length && (
              <p id="saved-field-rules" className="text-sm text-muted-foreground">
                {savedAssignments && "Saved assignments cannot be removed. "}
                Requirements on saved task types need a migration.
              </p>
            )}
            {!value.catalog.variants.some((variant) =>
              variant.fields.some((item) => item.fieldId === field.id),
            ) && <FieldError>Choose at least one task type before saving.</FieldError>}
            <AppTable
              name={`Task types for ${field.name}`}
              columns={columns}
              data={value.catalog.variants}
              getRowId={(variant) => variant.id}
              pagination={{ mode: "client", pageSize: 100 }}
              empty={{ title: "No task types", icon: Type }}
              renderMobileRow={(variant) => {
                const row = controls(variant);
                return (
                  <div className="grid gap-3 py-2">
                    <div className="flex min-h-11 items-center">{row.applies}</div>
                    <Field orientation="horizontal">
                      <FieldLabel htmlFor={`${field.id}-${variant.id}-required`}>
                        Required
                      </FieldLabel>
                      {row.required}
                    </Field>
                    {row.defaultValue}
                  </div>
                );
              }}
            />
          </div>
        </SettingsSection>
      </SettingsPanel>
    </section>
  );
}
