import { pipelineFormSchema, toStagesInput } from "@substrate/contracts/crm/forms";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { errorText } from "@/features/records/format";
import { recordQueries, useCrmWrite } from "@/features/records/queries";
import type { Stage } from "@/features/records/requests";
import { SelectField } from "@/features/records/ui/fields";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { QueryScope } from "@/queries/keys";
import { ArrowDown, ArrowUp, Plus } from "lucide-react-native";

// Hermes may not list currencies; the common ones cover a phone's picker then.
const currencies = (() => {
  try {
    return Intl.supportedValuesOf("currency");
  } catch {
    return ["AUD", "CAD", "CHF", "CNY", "EUR", "GBP", "INR", "JPY", "NZD", "SEK", "USD"];
  }
})();

/** CRM settings, as the web Settings section: the default currency, then the pipeline stages. */
export function CrmSettingsPage({ scope, canEdit }: { scope: QueryScope; canEdit: boolean }) {
  const settings = useQuery(recordQueries.crmSettings(scope));
  const pipeline = useQuery(recordQueries.pipeline(scope));
  const pull = usePullRefresh(() => Promise.all([settings.refetch(), pipeline.refetch()]));
  return (
    <ScrollView
      contentContainerClassName="gap-8 px-4 py-5"
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <Text className="text-xl font-semibold" accessibilityRole="header">
        CRM settings
      </Text>
      <Section
        title="Deal defaults"
        description="Applies to new deals only. Existing deals stay unchanged."
      >
        <Loaded
          query={settings}
          onRetry={() => void settings.refetch()}
          noun="CRM settings"
          rows={1}
          render={(data) => (
            <DealDefaults
              key={data.defaultCurrency ?? ""}
              scope={scope}
              saved={data.defaultCurrency ?? ""}
              canEdit={canEdit}
            />
          )}
        />
      </Section>
      <Section title="Pipeline" description="Renaming or reordering keeps deal history.">
        <Loaded
          query={pipeline}
          onRetry={() => void pipeline.refetch()}
          noun="pipeline settings"
          rows={3}
          render={(data) => (
            <PipelineStages
              key={pipeline.dataUpdatedAt}
              scope={scope}
              stages={data}
              canEdit={canEdit}
            />
          )}
        />
      </Section>
    </ScrollView>
  );
}

/** A settings card's body: its loading rows, its error, or the loaded content. */
function Loaded<T>({
  query,
  onRetry,
  noun,
  rows,
  render,
}: {
  query: { data: T | undefined; isPending: boolean; error: Error | null };
  onRetry: () => void;
  noun: string;
  rows: number;
  render: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) return render(query.data);
  if (query.isPending) return <LoadingRows rows={rows} label={`Loading ${noun}`} />;
  return <ErrorState compact error={query.error} noun={noun} onRetry={onRetry} />;
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <View className="gap-3">
      <View className="gap-1">
        <Text className="text-base font-semibold" accessibilityRole="header">
          {title}
        </Text>
        <Text className="text-sm text-muted-foreground">{description}</Text>
      </View>
      <View className="gap-4 rounded-xl border border-border bg-card p-4">{children}</View>
    </View>
  );
}

/** Discard and Save under a card with unsaved edits, as the web settings footer. */
function SaveFooter({
  pending,
  error,
  canSave = true,
  onDiscard,
  onSave,
}: {
  pending: boolean;
  error?: string;
  canSave?: boolean;
  onDiscard: () => void;
  onSave: () => void;
}) {
  return (
    <View className="gap-2 border-t border-border pt-3">
      {error ? <Text className="text-sm text-destructive">{error}</Text> : null}
      <View className="flex-row justify-end gap-2">
        <Button variant="outline" size="sm" disabled={pending} onPress={onDiscard}>
          <Text>Discard</Text>
        </Button>
        <Button size="sm" disabled={pending || !canSave} onPress={onSave}>
          <Text>{pending ? "Saving…" : "Save"}</Text>
        </Button>
      </View>
    </View>
  );
}

function DealDefaults({
  scope,
  saved,
  canEdit,
}: {
  scope: QueryScope;
  saved: string;
  canEdit: boolean;
}) {
  const write = useCrmWrite(scope);
  const [currency, setCurrency] = useState(saved);
  const dirty = currency !== saved;
  return (
    <>
      <Text className="text-sm font-medium">Currency</Text>
      <SelectField
        label="Default currency"
        value={currency}
        onChange={setCurrency}
        disabled={!canEdit || write.isPending}
        searchable
        choices={[
          { value: "", label: "Not set" },
          ...currencies.map((value) => ({ value, label: value })),
        ]}
      />
      {!currency ? (
        <Text className="text-sm text-muted-foreground">
          No default set. Choose a currency when you add an amount to a deal.
        </Text>
      ) : null}
      {!canEdit ? (
        <Text className="text-sm text-muted-foreground">
          Only workspace owners and admins can change CRM settings.
        </Text>
      ) : null}
      {canEdit && (dirty || write.isPending || write.error) ? (
        <SaveFooter
          pending={write.isPending}
          error={
            write.error
              ? errorText(write.error, "Couldn't save CRM defaults. Try again.")
              : undefined
          }
          onDiscard={() => {
            setCurrency(saved);
            write.reset();
          }}
          onSave={() =>
            write.mutate({ action: "updateSettings", defaultCurrency: currency || null })
          }
        />
      ) : null}
    </>
  );
}

type DraftStage = { key: string; id?: string; name: string };

function PipelineStages({
  scope,
  stages,
  canEdit,
}: {
  scope: QueryScope;
  stages: Stage[];
  canEdit: boolean;
}) {
  const write = useCrmWrite(scope);
  const saved: DraftStage[] = stages.flatMap((stage) =>
    stage.retired ? [] : [{ key: stage.id, id: stage.id, name: stage.name }],
  );
  const [rows, setRows] = useState(saved);
  const [added, setAdded] = useState(0);
  const dirty =
    rows.length !== saved.length ||
    rows.some((row, index) => row.id !== saved[index]?.id || row.name !== saved[index]?.name);
  const invalidName = rows.some((stage) => !stage.name.trim());
  const move = (index: number, to: number) =>
    setRows((current) => {
      const next = [...current];
      const [row] = next.splice(index, 1);
      next.splice(to, 0, row!);
      return next;
    });
  const saveError = write.error
    ? errorText(write.error, "Couldn't save the pipeline. Check the stage names and try again.")
    : undefined;
  return (
    <>
      {rows.map((stage, index) => (
        <View key={stage.key} className="flex-row items-center gap-2">
          <Text className="w-5 text-xs tabular-nums text-muted-foreground">{index + 1}</Text>
          <Input
            value={stage.name}
            maxLength={100}
            editable={canEdit && !write.isPending}
            accessibilityLabel={`Stage ${index + 1} name`}
            aria-invalid={!stage.name.trim() || undefined}
            onChangeText={(name) =>
              setRows((current) =>
                current.map((row) => (row.key === stage.key ? { ...row, name } : row)),
              )
            }
            className="flex-1"
          />
          {canEdit ? (
            <>
              <Button
                variant="ghost"
                size="icon-lg"
                disabled={index === 0 || write.isPending}
                accessibilityLabel={`Move ${stage.name} up`}
                onPress={() => move(index, index - 1)}
              >
                <Icon as={ArrowUp} className="size-4 text-foreground" />
              </Button>
              <Button
                variant="ghost"
                size="icon-lg"
                disabled={index === rows.length - 1 || write.isPending}
                accessibilityLabel={`Move ${stage.name} down`}
                onPress={() => move(index, index + 1)}
              >
                <Icon as={ArrowDown} className="size-4 text-foreground" />
              </Button>
            </>
          ) : null}
        </View>
      ))}
      {canEdit ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={rows.length >= 20 || write.isPending}
          onPress={() => {
            setRows((current) => [...current, { key: `new-${added}`, name: "New stage" }]);
            setAdded((count) => count + 1);
          }}
        >
          <Icon as={Plus} className="size-4 text-foreground" />
          <Text>Add stage</Text>
        </Button>
      ) : null}
      {canEdit && (dirty || write.isPending || write.error) ? (
        <SaveFooter
          pending={write.isPending}
          error={invalidName ? "Enter a name for each stage." : saveError}
          canSave={pipelineFormSchema.safeParse({ stages: rows }).success}
          onDiscard={() => {
            setRows(saved);
            write.reset();
          }}
          onSave={() =>
            write.mutate({ action: "configureStages", stages: toStagesInput({ stages: rows }) })
          }
        />
      ) : null}
    </>
  );
}
