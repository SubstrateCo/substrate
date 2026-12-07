import { useInfiniteQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { NewDeal } from "./companies/company-detail";
import { DealPipeline } from "./deals/deal-pipeline";
import { ExportRecords } from "./export-records";
import { CrmSettingsPage } from "./settings/crm-settings-page";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Pressable } from "@/components/ui/pressable";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import type { FilterField } from "@/features/records/filters";
import { formatMoney } from "@/features/records/format";
import { recordQueries, useRecordScope } from "@/features/records/queries";
import type { WorkspaceScreenProps } from "@/features/records/types";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { useDebounced } from "@/features/records/ui/layout";
import { PagedList } from "@/features/records/ui/record-list";
import { Chip, Row } from "@/features/records/ui/rows";
import { ActionSheet } from "@/features/records/ui/sheet";
import { EmptyState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { firstParam } from "@/lib/navigation";
import type { QueryScope } from "@/queries/keys";
import { router, useLocalSearchParams } from "expo-router";
import { Archive, Blocks, ChevronDown, Download, Handshake, Plus } from "lucide-react-native";

const sections = [
  { value: "deals", label: "Deals" },
  { value: "settings", label: "Settings" },
] as const;
type Section = (typeof sections)[number]["value"];

const views = [
  { value: "pipeline", label: "Pipeline" },
  { value: "list", label: "List" },
] as const;
type DealView = (typeof views)[number]["value"];

const recordsField: FilterField<"records"> = {
  id: "records",
  label: "Records",
  icon: Archive,
  options: [
    { value: "active", label: "Active" },
    { value: "archived", label: "Archived" },
  ],
};

/** The CRM app, as the web phone layout: Deals (Pipeline or List) and Settings. */
export function CrmApp({ organizationId, onOpenRecord }: WorkspaceScreenProps) {
  const scope = useRecordScope(organizationId);
  const apps = useWorkspaceApps(scope);
  const admin = useOrganizationAdmin(organizationId);
  const params = useLocalSearchParams<{ section?: string }>();
  const section: Section = firstParam(params.section) === "settings" ? "settings" : "deals";
  const [menu, setMenu] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [archived, setArchived] = useState(false);
  if (apps.query.isPending) return <LoadingRows label="Loading CRM" />;
  if (!apps.enabled("crm"))
    return (
      <EmptyState
        icon={Blocks}
        title="CRM is disabled"
        description="This workspace app is disabled. Existing data is preserved. An owner or admin can enable it for everyone in Apps settings."
      />
    );
  const label = sections.find((option) => option.value === section)!.label;
  return (
    <View className="flex-1 bg-surface" testID="crm-screen">
      <View className="h-12 flex-row items-center gap-1 border-b border-border pl-2 pr-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`CRM section: ${label}`}
          onPress={() => setMenu(true)}
          className="h-9 min-w-0 flex-1 flex-row items-center gap-1 rounded-md px-2"
        >
          <Text className="shrink text-[15px] font-medium" accessibilityRole="header">
            {label}
          </Text>
          <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
        </Pressable>
        {section === "deals" && admin.allowed ? (
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="Export deals"
            onPress={() => setExporting(true)}
          >
            <Icon as={Download} className="size-4 text-foreground" />
          </Button>
        ) : null}
        {section === "deals" ? (
          <Button size="sm" onPress={() => setCreating(true)} testID="crm-create">
            <Icon as={Plus} className="size-4 text-primary-foreground" />
            <Text>New deal</Text>
          </Button>
        ) : null}
      </View>
      {section === "deals" ? (
        <Deals
          scope={scope}
          archived={archived}
          onArchivedChange={setArchived}
          onOpenRecord={onOpenRecord}
          onCreate={() => setCreating(true)}
        />
      ) : (
        <CrmSettingsPage scope={scope} canEdit={admin.allowed} />
      )}
      {menu ? (
        <ActionSheet
          title="CRM"
          onClose={() => setMenu(false)}
          actions={sections.map((option) => ({
            label: option.label,
            onPress: () => router.setParams({ section: option.value }),
          }))}
        />
      ) : null}
      {creating ? (
        <NewDeal
          organizationId={organizationId}
          onOpenRecord={onOpenRecord}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {exporting ? (
        <ExportRecords
          scope={scope}
          kind="deals"
          archived={archived}
          onClose={() => setExporting(false)}
        />
      ) : null}
    </View>
  );
}

function Deals({
  scope,
  archived,
  onArchivedChange,
  onOpenRecord,
  onCreate,
}: {
  scope: QueryScope;
  archived: boolean;
  onArchivedChange: (archived: boolean) => void;
  onOpenRecord: WorkspaceScreenProps["onOpenRecord"];
  onCreate: () => void;
}) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<DealView>("pipeline");
  const term = useDebounced(search.trim());
  const pipeline = view === "pipeline" && !archived;
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-2 px-3 pt-3">
        <Input
          value={search}
          onChangeText={setSearch}
          placeholder="Search deals"
          accessibilityLabel="Search deals"
          autoCorrect={false}
          returnKeyType="search"
          className="h-9 flex-1"
        />
        <SegmentedControl
          accessibilityLabel="Deal view"
          value={view}
          options={views}
          onValueChange={setView}
          className="w-44"
        />
      </View>
      <FilterBar
        label="Deal filters"
        fields={[recordsField]}
        value={archived ? { records: ["archived"] } : {}}
        onChange={(next) => onArchivedChange(next.records?.[0] === "archived")}
      />
      {pipeline ? (
        <DealPipeline scope={scope} search={term} onOpenRecord={onOpenRecord} onCreate={onCreate} />
      ) : (
        <DealList
          scope={scope}
          search={term}
          archived={archived}
          onOpenRecord={onOpenRecord}
          onCreate={onCreate}
        />
      )}
    </View>
  );
}

function DealList({
  scope,
  search,
  archived,
  onOpenRecord,
  onCreate,
}: {
  scope: QueryScope;
  search: string;
  archived: boolean;
  onOpenRecord: WorkspaceScreenProps["onOpenRecord"];
  onCreate: () => void;
}) {
  const query = useInfiniteQuery(
    recordQueries.deals(scope, search, archived ? "archived" : "active"),
  );
  const filtered = !!search || archived;
  return (
    <PagedList
      query={query}
      noun="deals"
      items={(pages) => pages.flat()}
      keyOf={(row) => row.entityId}
      empty={{
        icon: Handshake,
        title: filtered ? "No matching deals" : "No deals yet",
        action: filtered ? undefined : (
          <Button onPress={onCreate}>
            <Icon as={Plus} className="size-4 text-primary-foreground" />
            <Text>New deal</Text>
          </Button>
        ),
      }}
      renderItem={(row) => (
        <Row
          title={row.title}
          subtitle={row.amount === null ? "Amount not set" : formatMoney(row.amount, row.currency)}
          trailing={
            row.outcome !== "open" ? (
              <Chip label={row.outcome === "won" ? "Won" : "Lost"} tone="outline" />
            ) : undefined
          }
          onPress={() => onOpenRecord({ kind: "deal", id: row.entityId })}
        />
      )}
    />
  );
}
