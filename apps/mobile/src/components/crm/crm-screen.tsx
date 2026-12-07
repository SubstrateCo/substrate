import { useInfiniteQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { NewDeal } from "./companies/company-detail";
import { CompanyForm } from "./companies/company-form";
import { CrmReports } from "./crm-reports";
import { CrmSettingsSheet } from "./crm-settings";
import { PipelineBoard } from "./deals/pipeline";
import { ExportRecords } from "./export-records";
import { ContactForm } from "@/components/contacts/contact-form";
import { InteractionsScreen } from "@/components/interactions/interactions-screen";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import type { CrmSection } from "@/features/records/crm/navigation/crm-navigation";
import { crmToolbarActions } from "@/features/records/crm/navigation/crm-toolbar";
import type { FilterField } from "@/features/records/filters";
import {
  formatDate,
  formatMoney,
  newRequestId,
  outcomeLabels,
  outcomeTones,
} from "@/features/records/format";
import {
  recordQueries,
  useCreateContact,
  useCreateCompany,
  useRecordScope,
} from "@/features/records/queries";
import type { OnOpenRecord, WorkspaceScreenProps } from "@/features/records/types";
import { FilterBar } from "@/features/records/ui/filter-bar";
import { ListToolbar, SearchBar, useDebounced } from "@/features/records/ui/layout";
import { PagedList } from "@/features/records/ui/record-list";
import { Chip, Row, Segments } from "@/features/records/ui/rows";
import { ErrorState, LoadingRows, Notice } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { firstParam } from "@/lib/navigation";
import type { QueryScope } from "@/queries/keys";
import { router, useLocalSearchParams } from "expo-router";
import {
  Archive,
  Building2,
  Download,
  Handshake,
  Plus,
  Settings2,
  UserRound,
} from "lucide-react-native";

/** The web app this screen shows: Contacts lists people and companies; CRM lists deals. */
export type CrmApp = "contacts" | "crm";
export type CrmScreenProps = WorkspaceScreenProps & { app: CrmApp };

const appSections = {
  contacts: [
    { value: "contacts", label: "People" },
    { value: "companies", label: "Companies" },
  ],
  crm: [
    { value: "deals", label: "Deals" },
    { value: "pipeline", label: "Pipeline" },
    { value: "reports", label: "Reports" },
  ],
} as const satisfies Record<CrmApp, readonly { value: CrmSection; label: string }[]>;

/** The route's `section` names people as the web does. */
const routeSections = { people: "contacts" } as const satisfies Record<string, CrmSection>;

/** The route's `section` as this screen's section, or the app's first one. */
function sectionFor(app: CrmApp, param: string | undefined): CrmSection {
  const options = appSections[app];
  const value = param === "people" ? routeSections.people : param;
  return options.find((option) => option.value === value)?.value ?? options[0].value;
}

const byName =
  <T,>(name: (row: T) => string) =>
  (a: T, b: T) =>
    name(a).localeCompare(name(b));
const crmSections = new Set<CrmSection>(["deals", "pipeline", "reports"]);
const recordsField: FilterField<"records"> = {
  id: "records",
  label: "Records",
  icon: Archive,
  required: true,
  options: [
    { value: "active", label: "Active" },
    { value: "archived", label: "Archived" },
  ],
};
const createLabels: Record<CrmSection, string> = {
  contacts: "New contact",
  companies: "New company",
  deals: "New deal",
  pipeline: "New deal",
  interactions: "Log interaction",
  reports: "New deal",
};

export function CrmScreen({ organizationId, onOpenRecord, app }: CrmScreenProps) {
  const scope = useRecordScope(organizationId);
  const apps = useWorkspaceApps(scope);
  const admin = useOrganizationAdmin(organizationId);
  const crm = apps.enabled("crm");
  const params = useLocalSearchParams<{ section?: string }>();
  const section = sectionFor(app, firstParam(params.section));
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingStages, setEditingStages] = useState(false);
  const [settings, setSettings] = useState(() => firstParam(params.section) === "settings");
  const [exporting, setExporting] = useState(false);
  if (apps.query.isPending) return <LoadingRows label="Loading contacts" />;
  const current: CrmSection = !crm && crmSections.has(section) ? "contacts" : section;
  const actions = crmToolbarActions({
    section: current,
    crm: crm && app === "crm",
    admin: admin.allowed,
  });
  const archivable =
    (crm || current === "companies") &&
    current !== "pipeline" &&
    current !== "interactions" &&
    current !== "reports";
  return (
    <View className="flex-1 bg-surface" testID="crm-screen">
      <ListToolbar title={app === "crm" ? "CRM" : "Contacts"}>
        {actions.export ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={() => setExporting(true)}
            accessibilityLabel={`Export ${current}`}
          >
            <Icon as={Download} className="size-5 text-foreground" />
          </Button>
        ) : null}

        {actions.editStages ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={() => setEditingStages(true)}
            accessibilityLabel="Edit pipeline stages"
          >
            <Icon as={Settings2} className="size-5 text-foreground" />
          </Button>
        ) : null}
        {actions.settings ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={() => setSettings(true)}
            accessibilityLabel="CRM settings"
          >
            <Icon as={Settings2} className="size-5 text-foreground" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          onPress={() => setCreating(true)}
          accessibilityLabel={createLabels[current]}
          testID="crm-create"
        >
          <Icon as={Plus} className="size-5 text-foreground" />
        </Button>
      </ListToolbar>
      <Segments
        label={app === "crm" ? "CRM section" : "Contacts section"}
        value={current}
        onChange={(next) => {
          router.setParams({ section: next === "contacts" ? "people" : next });
          setArchived(false);
        }}
        options={appSections[app]}
      />
      {apps.query.isError ? (
        <ErrorState
          compact
          error={apps.query.error}
          noun="CRM settings"
          onRetry={() => void apps.query.refetch()}
        />
      ) : null}
      <SectionBody
        section={current}
        scope={scope}
        archived={archived && archivable}
        filters={
          archivable ? (
            <>
              <FilterBar
                label="Record filters"
                fields={[recordsField]}
                value={{ records: [archived ? "archived" : "active"] }}
                onChange={(next) => setArchived(next.records[0] === "archived")}
              />
              {archived ? <Notice icon={Archive}>Showing archived records.</Notice> : null}
            </>
          ) : null
        }
        onOpenRecord={onOpenRecord}
        creating={creating}
        onCreateClose={() => setCreating(false)}
        editingStages={editingStages && actions.editStages}
        onStagesClose={() => setEditingStages(false)}
      />
      {creating && (current === "deals" || current === "pipeline" || current === "reports") ? (
        <NewDeal
          organizationId={organizationId}
          onOpenRecord={onOpenRecord}
          onClose={() => setCreating(false)}
        />
      ) : null}
      {settings && crm && app === "crm" ? (
        <CrmSettingsSheet
          scope={scope}
          canEdit={admin.allowed}
          onClose={() => setSettings(false)}
        />
      ) : null}
      {exporting &&
      actions.export &&
      (current === "contacts" || current === "companies" || current === "deals") ? (
        <ExportRecords
          scope={scope}
          kind={current}
          archived={archived}
          onClose={() => setExporting(false)}
        />
      ) : null}
    </View>
  );
}

function SectionBody({
  section,
  editingStages,
  onStagesClose,
  ...props
}: ListProps & {
  section: CrmSection;
  creating: boolean;
  onCreateClose: () => void;
  editingStages: boolean;
  onStagesClose: () => void;
}) {
  switch (section) {
    case "reports":
      return <CrmReports scope={props.scope} onOpenRecord={props.onOpenRecord} />;
    case "contacts":
      return <ContactList {...props} />;
    case "companies":
      return <CompanyList {...props} />;
    case "deals":
      return <DealList {...props} />;
    case "pipeline":
      return (
        <PipelineBoard
          scope={props.scope}
          onOpenRecord={props.onOpenRecord}
          editingStages={editingStages}
          onStagesClose={onStagesClose}
        />
      );
    case "interactions":
      return (
        <InteractionsScreen
          scope={props.scope}
          onOpenRecord={props.onOpenRecord}
          logging={props.creating}
          onLogClose={props.onCreateClose}
        />
      );
  }
}
function emptyTitle(noun: string, term: string, archived: boolean, fallback: string) {
  if (term) return `No ${noun} match`;
  return archived ? `No archived ${noun}` : fallback;
}

type ListProps = {
  scope: QueryScope;
  archived: boolean;
  onOpenRecord: OnOpenRecord;
  filters: ReactNode;
};

type CreatableListProps = ListProps & { creating: boolean; onCreateClose: () => void };

function useListSearch() {
  const [search, setSearch] = useState("");
  return { search, setSearch, term: useDebounced(search.trim()) };
}

function ContactList({
  scope,
  archived,
  onOpenRecord,
  filters,
  creating,
  onCreateClose,
}: CreatableListProps) {
  const { search, setSearch, term } = useListSearch();
  const query = useInfiniteQuery(
    recordQueries.contacts(scope, term, archived ? "archived" : "active"),
  );
  const write = useCreateContact(scope);
  return (
    <View className="flex-1">
      <SearchBar value={search} onChange={setSearch} placeholder="Search contacts" />
      {filters}
      <PagedList
        query={query}
        noun="contacts"
        items={(pages) => pages.flat().sort(byName((row) => row.contact.displayName))}
        keyOf={(row) => row.contact.entityId}
        empty={{
          icon: UserRound,
          title: emptyTitle("contacts", term, archived, "No contacts yet"),
          description:
            term || archived
              ? undefined
              : "Add the people you work with to log interactions and link deals.",
        }}
        renderItem={(row) => (
          <Row
            title={row.contact.displayName}
            subtitle={
              [row.contact.givenName, row.contact.familyName].filter(Boolean).join(" ") || undefined
            }
            leading={<Icon as={UserRound} className="size-4 text-muted-foreground" />}
            trailing={row.archivedAt ? <Chip label="Archived" tone="outline" /> : undefined}
            onPress={() => onOpenRecord({ kind: "contact", id: row.contact.entityId })}
          />
        )}
      />
      {creating ? (
        <ContactForm
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            onCreateClose();
          }}
          onSubmit={(draft) =>
            write.mutate(draft, {
              onSuccess: (id) => {
                onCreateClose();
                onOpenRecord({ kind: "contact", id });
              },
            })
          }
        />
      ) : null}
    </View>
  );
}

function CompanyList({
  scope,
  archived,
  onOpenRecord,
  filters,
  creating,
  onCreateClose,
}: CreatableListProps) {
  const { search, setSearch, term } = useListSearch();
  const query = useInfiniteQuery(
    recordQueries.companies(scope, term, archived ? "archived" : "active"),
  );
  return (
    <View className="flex-1">
      <SearchBar value={search} onChange={setSearch} placeholder="Search companies" />
      {filters}
      <PagedList
        query={query}
        noun="companies"
        items={(pages) => pages.flat().sort(byName((row) => row.name))}
        keyOf={(row) => row.entityId}
        empty={{
          icon: Building2,
          title: emptyTitle("companies", term, archived, "No companies yet"),
          description: term || archived ? undefined : "Add the companies your contacts work for.",
        }}
        renderItem={(row) => (
          <Row
            title={row.name}
            subtitle={row.domain ?? undefined}
            leading={<Icon as={Building2} className="size-4 text-muted-foreground" />}
            onPress={() => onOpenRecord({ kind: "company", id: row.entityId })}
          />
        )}
      />
      {creating ? (
        <NewCompany scope={scope} onOpenRecord={onOpenRecord} onClose={onCreateClose} />
      ) : null}
    </View>
  );
}

function NewCompany({
  scope,
  onOpenRecord,
  onClose,
}: {
  scope: QueryScope;
  onOpenRecord: OnOpenRecord;
  onClose: () => void;
}) {
  const write = useCreateCompany(scope);
  const [requestId] = useState(newRequestId);
  return (
    <CompanyForm
      pending={write.isPending}
      error={write.error}
      onClose={onClose}
      onSubmit={(draft) =>
        write.mutate(
          { requestId, ...draft },
          {
            onSuccess: (id) => {
              onClose();
              onOpenRecord({ kind: "company", id });
            },
          },
        )
      }
    />
  );
}

function DealList({ scope, archived, onOpenRecord, filters }: ListProps) {
  const { search, setSearch, term } = useListSearch();
  const query = useInfiniteQuery(
    recordQueries.deals(scope, term, archived ? "archived" : "active"),
  );
  return (
    <View className="flex-1">
      <SearchBar value={search} onChange={setSearch} placeholder="Search deals" />
      {filters}
      <PagedList
        query={query}
        noun="deals"
        items={(pages) => pages.flat().sort(byName((row) => row.title))}
        keyOf={(row) => row.entityId}
        empty={{
          icon: Handshake,
          title: emptyTitle("deals", term, archived, "No deals you can read"),
        }}
        renderItem={(row) => (
          <Row
            title={row.title}
            subtitle={
              [
                formatMoney(row.amount, row.currency),
                row.expectedCloseDate ? `Close ${formatDate(row.expectedCloseDate)}` : null,
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
            leading={<Icon as={Handshake} className="size-4 text-muted-foreground" />}
            trailing={<Chip label={outcomeLabels[row.outcome]} tone={outcomeTones[row.outcome]} />}
            onPress={() => onOpenRecord({ kind: "deal", id: row.entityId })}
          />
        )}
      />
    </View>
  );
}
