import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { contextSearchKinds } from "@substrate/contracts/context/input";
import { recordTypes } from "@substrate/contracts/records";
import { referenceLabel } from "@substrate/contracts/tables/cells";
import type {
  RecordReference,
  ReferenceableType,
  TableColumn,
} from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { searchContext } from "@/features/messaging/api/context";
import { recordIcons } from "@/features/messaging/references/record-icons";
import { useDebounced } from "@/features/records/ui/layout";
import { Row } from "@/features/records/ui/rows";
import { ErrorState } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { Lock, X } from "lucide-react-native";

type RecordColumn = Extract<TableColumn, { type: "record" }>;

const searchable = (type: ReferenceableType) => contextSearchKinds.some((kind) => kind === type);

export function ReferenceIcon({ reference }: { reference: RecordReference }) {
  return (
    <Icon
      as={reference.title === null ? Lock : recordIcons[reference.entityType]}
      className="text-muted-foreground"
    />
  );
}

/**
 * Chooses the records of a record cell. Search covers the column's types whose apps are on.
 * `current` holds the references the cell had, so chosen IDs keep their labels.
 */
export function RecordPicker({
  scope,
  column,
  value,
  current,
  onChange,
}: {
  scope: QueryScope;
  column: RecordColumn;
  value: string[];
  current: RecordReference[];
  onChange: (value: string[]) => void;
}) {
  const apps = useWorkspaceApps(scope);
  const kinds = column.types.filter(
    (type) =>
      !!apps.enabledApps && requiredAppsForEntityType(type).every(apps.enabled) && searchable(type),
  );
  const [selectedKind, setKind] = useState<ReferenceableType | undefined>(kinds.at(0));
  const kind = kinds.find((item) => item === selectedKind) ?? kinds.at(0);
  const [query, setQuery] = useState("");
  const search = useDebounced(query);
  const [known, setKnown] = useState(
    () => new Map(current.map((reference) => [reference.entityId, reference])),
  );
  const results = useQuery({
    queryKey: [...queryKeys.domain(scope, "tables"), "record-search", kind, search],
    queryFn: ({ signal }) =>
      searchContext(
        { organizationId: scope.organizationId, query: search, kind: kind!, limit: 20 },
        signal,
      ),
    enabled: kind !== undefined,
  });
  const chosen = value.flatMap((id) => {
    const reference = known.get(id);
    return reference ? [reference] : [];
  });
  const choose = (reference: RecordReference) => {
    setKnown(new Map(known).set(reference.entityId, reference));
    if (value.includes(reference.entityId)) return;
    onChange(column.multiple ? [...value, reference.entityId] : [reference.entityId]);
  };
  const pending = query !== search || results.isPending;
  return (
    <View className="gap-3">
      <Label>{column.name}</Label>
      {chosen.length > 0 ? (
        <View className="flex-row flex-wrap gap-1" accessibilityLabel={`Chosen ${column.name}`}>
          {chosen.map((reference) => (
            <View
              key={reference.entityId}
              className="flex-row items-center gap-1 rounded-md border border-border pl-1.5"
            >
              <ReferenceIcon reference={reference} />
              <Text className="shrink text-xs" numberOfLines={1}>
                {referenceLabel(reference)}
              </Text>
              <Button
                variant="ghost"
                size="icon-xs"
                accessibilityLabel={`Remove ${referenceLabel(reference)}`}
                onPress={() => onChange(value.filter((id) => id !== reference.entityId))}
              >
                <Icon as={X} />
              </Button>
            </View>
          ))}
        </View>
      ) : (
        <Text className="text-sm text-muted-foreground">No records chosen.</Text>
      )}
      {kind === undefined ? (
        <Text className="text-sm text-muted-foreground">
          The record types of this column cannot be searched while their apps are off.
        </Text>
      ) : (
        <>
          {kinds.length > 1 ? (
            <SegmentedControl
              variant="line"
              accessibilityLabel="Record type"
              value={kind}
              onValueChange={(next) => setKind(kinds.find((item) => item === next))}
              options={kinds.map((option) => ({
                value: option,
                label: recordTypes[option].plural,
              }))}
            />
          ) : null}
          <Input
            value={query}
            onChangeText={setQuery}
            placeholder={`Search ${recordTypes[kind].plural.toLowerCase()}`}
            accessibilityLabel={`Search ${recordTypes[kind].plural.toLowerCase()}`}
            autoCorrect={false}
            autoCapitalize="none"
          />
          <View className="-mx-4 border-t border-border">
            {results.error ? <ErrorState compact error={results.error} noun="records" /> : null}
            {!results.error && (pending || !results.data?.length) ? (
              <Text className="px-4 py-3 text-sm text-muted-foreground">
                {pending ? "Searching…" : "No records found."}
              </Text>
            ) : null}
            {pending
              ? null
              : (results.data ?? []).map((item) => {
                  const reference = { entityType: kind, entityId: item.id, title: item.title };
                  return (
                    <Row
                      key={item.id}
                      title={item.title}
                      leading={<ReferenceIcon reference={reference} />}
                      accessibilityLabel={`Choose ${item.title}`}
                      onPress={() => choose(reference)}
                    />
                  );
                })}
          </View>
        </>
      )}
    </View>
  );
}
