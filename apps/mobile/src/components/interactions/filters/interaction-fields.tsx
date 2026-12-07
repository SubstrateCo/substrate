import type { InteractionFilters } from "@substrate/contracts/context/interaction-filters";
import type { InteractionDirectory } from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { originLabels } from "../interaction-row";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { FilterField } from "@/features/records/filters";
import { interactionKindLabels, interactionKinds } from "@/features/records/format";
import type { InteractionFieldId } from "@/features/records/interactions/interaction-filters";
import { recordQueries } from "@/features/records/queries";
import { SelectField, TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";
import {
  CalendarRange,
  Hash,
  Inbox,
  MessageSquare,
  Repeat,
  Target,
  UserRound,
  X,
} from "lucide-react-native";

type Field = FilterField<InteractionFieldId>;

export function periodField({ allTime }: { allTime: boolean }): Field {
  return {
    id: "period",
    label: "Period",
    icon: CalendarRange,
    required: true,
    options: [
      { value: "7", label: "Last 7 days" },
      { value: "30", label: "Last 30 days" },
      ...(allTime ? [{ value: "all", label: "All time" }] : []),
    ],
  };
}

export const loggedByField: Field = {
  id: "loggedBy",
  label: "Logged by",
  icon: UserRound,
  required: true,
  options: [
    { value: "me", label: "Me" },
    { value: "anyone", label: "Anyone" },
  ],
};

export const typeField: Field = {
  id: "type",
  label: "Type",
  icon: MessageSquare,
  options: interactionKinds.map((kind) => ({ value: kind, label: interactionKindLabels[kind] })),
};

export function originField({ calendar }: { calendar: boolean }): Field {
  return {
    id: "origin",
    label: "Origin",
    icon: Inbox,
    options: [
      { value: "manual", label: originLabels.manual },
      { value: "message_publication", label: originLabels.message_publication },
      ...(calendar ? [{ value: "calendar_event", label: originLabels.calendar_event }] : []),
    ],
  };
}

export const frequencyField: Field = {
  id: "frequency",
  label: "Frequency",
  icon: Repeat,
  options: [{ value: "repeat", label: "2+ interactions" }],
};

export const scopeField: Field = {
  id: "scope",
  label: "Scope",
  icon: Target,
  required: true,
  options: [
    { value: "related", label: "Related contacts" },
    { value: "linked", label: "Explicit links" },
  ],
};

/** "Source calendar": the connected calendars, when the Calendar app is on. */
export function useSourceCalendarField(scope: QueryScope): Field[] {
  const apps = useWorkspaceApps(scope);
  const enabled = apps.enabled("calendar");
  const query = useQuery({ ...recordQueries.calendarSettings(scope), enabled });
  if (!enabled) return [];
  return [
    {
      id: "sourceCalendar",
      label: "Source calendar",
      icon: CalendarRange,
      multiple: true,
      pluralLabel: "calendars",
      loading: query.isPending,
      options: [
        ...(query.data?.accounts.flatMap((account) =>
          account.calendars.map((calendar) => ({ value: calendar.entityId, label: calendar.name })),
        ) ?? []),
        ...(query.data?.detachedCalendars.map((calendar) => ({
          value: calendar.entityId,
          label: calendar.name,
        })) ?? []),
      ],
    },
  ];
}

type CountOperator = NonNullable<InteractionDirectory["countOperator"]>;
const operators: { value: CountOperator; label: string; symbol: string }[] = [
  { value: "less than", label: "Less than", symbol: "<" },
  { value: "equal to", label: "Equal to", symbol: "=" },
  { value: "greater than", label: "Greater than", symbol: ">" },
  { value: "between", label: "Between", symbol: "–" },
];
type CountFilter = Pick<InteractionFilters, "countOperator" | "count" | "countUntil">;

const whole = (value: string) => (/^\d{1,7}$/.test(value) ? Number(value) : undefined);

/** "Interaction count" for the people directory: a pill that opens the operator and numbers. */
export function CountFilterButton({
  value,
  onChange,
}: {
  value: CountFilter;
  onChange: (value: CountFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const operator = operators.find((option) => option.value === value.countOperator);
  const label = operator
    ? `Interactions ${operator.value === "between" ? `${value.count}–${value.countUntil}` : `${operator.symbol} ${value.count}`}`
    : "Interaction count";
  return (
    <View className="flex-row items-center pr-2">
      <Button variant="outline" size="sm" accessibilityLabel={label} onPress={() => setOpen(true)}>
        <Icon as={Hash} className="size-4 text-muted-foreground" />
        <Text>{label}</Text>
      </Button>
      {operator ? (
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Remove interaction count filter"
          onPress={() => onChange({})}
        >
          <Icon as={X} className="size-4 text-muted-foreground" />
        </Button>
      ) : null}
      {open ? (
        <CountSheet value={value} onChange={onChange} onClose={() => setOpen(false)} />
      ) : null}
    </View>
  );
}

function CountSheet({
  value,
  onChange,
  onClose,
}: {
  value: CountFilter;
  onChange: (value: CountFilter) => void;
  onClose: () => void;
}) {
  const [operator, setOperator] = useState<CountOperator>(value.countOperator ?? "greater than");
  const [from, setFrom] = useState(value.count?.toString() ?? "");
  const [until, setUntil] = useState(value.countUntil?.toString() ?? "");
  const count = whole(from);
  const countUntil = whole(until);
  const valid =
    count !== undefined &&
    (operator !== "between" || (countUntil !== undefined && countUntil >= count));
  return (
    <FormSheet
      title="Interaction count"
      saveLabel="Apply"
      dirty
      pending={false}
      canSave={valid}
      onClose={onClose}
      onSave={() => {
        onChange({
          countOperator: operator,
          count,
          countUntil: operator === "between" ? countUntil : undefined,
        });
        onClose();
      }}
    >
      <SelectField
        label="Interactions"
        value={operator}
        onChange={setOperator}
        choices={operators.map(({ value: option, label }) => ({ value: option, label }))}
      />
      <TextField
        label={operator === "between" ? "From" : "Count"}
        value={from}
        onChange={setFrom}
        keyboardType="number-pad"
        maxLength={7}
      />
      {operator === "between" ? (
        <TextField
          label="To"
          value={until}
          onChange={setUntil}
          keyboardType="number-pad"
          maxLength={7}
          error={
            count !== undefined && countUntil !== undefined && countUntil < count
              ? "Enter a number at least as large as the first."
              : null
          }
        />
      ) : null}
    </FormSheet>
  );
}
