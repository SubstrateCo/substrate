import type { CellValue, RecordReference, TableColumn } from "@substrate/contracts/tables/input";

import { useState } from "react";
import { View } from "react-native";

import { CheckMark } from "./check-box";
import { RecordPicker } from "./record-picker";
import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { DateTimeField } from "@/components/ui/date-time-field";
import { haptic } from "@/components/ui/haptics";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";
import { DateField, SelectField, SwitchField, TextField } from "@/features/records/ui/fields";
import { Row } from "@/features/records/ui/rows";
import type { TableActor } from "@/features/tables/requests";
import type { QueryScope } from "@/queries/keys";

/** One editor per column type, as the web cell dialog, with the phone's own pickers. */
export function CellEditor({
  scope,
  column,
  value,
  references,
  actors,
  onChange,
}: {
  scope: QueryScope;
  column: TableColumn;
  value: CellValue | undefined;
  /** A record cell's saved references, which label the IDs it already holds. */
  references: RecordReference[];
  actors: readonly TableActor[];
  onChange: (value: CellValue) => void;
}) {
  switch (column.type) {
    case "record":
      return (
        <RecordPicker
          scope={scope}
          column={column}
          value={Array.isArray(value) ? value.map(String) : []}
          current={references}
          onChange={onChange}
        />
      );
    case "checkbox":
      return (
        <SwitchField
          label={column.name}
          checked={value === true}
          onChange={(next) => onChange(next)}
        />
      );
    case "date":
      return <DateField label={column.name} value={String(value ?? "")} onChange={onChange} />;
    case "datetime":
      return (
        <View className="gap-2">
          <Label>{column.name}</Label>
          <DateTimeField
            mode="datetime"
            label={column.name}
            value={value ? new Date(String(value)) : null}
            onChange={(date) => onChange(date ? date.toISOString() : "")}
            placeholder="Not set"
            clearable
          />
          <Text className="text-sm text-muted-foreground">Uses your local time zone.</Text>
        </View>
      );
    case "select":
      return (
        <SelectField
          label={column.name}
          value={String(value ?? "")}
          choices={[
            { value: "", label: "Not set" },
            ...column.options.map((option) => ({ value: option.id, label: option.name })),
          ]}
          onChange={onChange}
        />
      );
    case "multi_select": {
      const chosen = Array.isArray(value) ? value.map(String) : [];
      return (
        <ChoiceList
          label={column.name}
          empty="No available choices."
          choices={column.options.map((option) => ({ id: option.id, label: option.name }))}
          chosen={chosen}
          onToggle={(id) =>
            onChange(chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id])
          }
        />
      );
    }
    case "actor":
      return (
        <PeopleEditor
          column={column}
          value={Array.isArray(value) ? value.map(String) : []}
          actors={actors}
          onChange={onChange}
        />
      );
    case "number":
      return (
        <TextField
          label={column.name}
          value={String(value ?? "")}
          onChange={onChange}
          keyboardType="numeric"
          autoFocus
        />
      );
    case "url":
      return (
        <TextField
          label={column.name}
          value={String(value ?? "")}
          onChange={onChange}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
        />
      );
    case "text":
      return (
        <TextField
          label={column.name}
          value={String(value ?? "")}
          onChange={onChange}
          multiline={column.multiline}
          maxLength={10_000}
          autoFocus
        />
      );
  }
}

/**
 * Edits a People cell: one person from a searchable picker, or a searchable list of chosen
 * people. People who are no longer offered stay in the value, as they did before the edit.
 */
function PeopleEditor({
  column,
  value,
  actors,
  onChange,
}: {
  column: Extract<TableColumn, { type: "actor" }>;
  value: string[];
  actors: readonly TableActor[];
  onChange: (value: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  if (!column.multiple)
    return (
      <SelectField
        label={column.name}
        value={value[0] ?? ""}
        searchable
        choices={[
          { value: "", label: "Not set" },
          ...actors.map((actor) => ({
            value: actor.entityId,
            label: actor.name,
            description: actor.email,
            icon: <PersonAvatar name={actor.name} image={actor.image} size="sm" />,
          })),
        ]}
        onChange={(next) => onChange(next ? [next] : [])}
      />
    );
  const query = search.trim().toLowerCase();
  const shown = query
    ? actors.filter((actor) => `${actor.name} ${actor.email}`.toLowerCase().includes(query))
    : actors;
  return (
    <View className="gap-2">
      <Label>{column.name}</Label>
      <Input
        value={search}
        onChangeText={setSearch}
        placeholder="Search people"
        accessibilityLabel="Search people"
        autoCorrect={false}
        autoCapitalize="none"
      />
      <View className="-mx-4 border-t border-border">
        {shown.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-muted-foreground">No people found.</Text>
        ) : null}
        {shown.map((actor) => {
          const checked = value.includes(actor.entityId);
          return (
            <Row
              key={actor.entityId}
              title={actor.name}
              subtitle={actor.email}
              leading={<CheckMark checked={checked} />}
              trailing={<PersonAvatar name={actor.name} image={actor.image} size="sm" />}
              accessibilityLabel={`${actor.name}${checked ? ", chosen" : ""}`}
              onPress={() => {
                haptic("selection");
                onChange(
                  checked
                    ? value.filter((id) => id !== actor.entityId)
                    : [...value, actor.entityId],
                );
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

/** Choices that each toggle on or off, as the web multi-select checkboxes. */
function ChoiceList({
  label,
  empty,
  choices,
  chosen,
  onToggle,
}: {
  label: string;
  empty: string;
  choices: { id: string; label: string }[];
  chosen: string[];
  onToggle: (id: string) => void;
}) {
  return (
    <View className="gap-2" accessibilityLabel={label}>
      <Label>{label}</Label>
      <View className="-mx-4 border-t border-border">
        {choices.length === 0 ? (
          <Text className="px-4 py-3 text-sm text-muted-foreground">{empty}</Text>
        ) : null}
        {choices.map((choice) => {
          const checked = chosen.includes(choice.id);
          return (
            <Row
              key={choice.id}
              title={choice.label}
              leading={<CheckMark checked={checked} />}
              accessibilityLabel={`${choice.label}${checked ? ", chosen" : ""}`}
              onPress={() => {
                haptic("selection");
                onToggle(choice.id);
              }}
            />
          );
        })}
      </View>
    </View>
  );
}
