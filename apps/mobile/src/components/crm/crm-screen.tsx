import { useInfiniteQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { CompanyForm } from "./companies/company-form";
import { CrmApp } from "./crm-app";
import { ExportRecords } from "./export-records";
import { ContactForm } from "@/components/contacts/contact-form";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useOrganizationAdmin } from "@/features/organizations/use-organization-admin";
import type { FilterField } from "@/features/records/filters";
import { newRequestId } from "@/features/records/format";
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
import { Archive, Building2, Download, Plus, UserRound } from "lucide-react-native";

/** The web app this screen shows: Contacts lists people and companies; CRM lists deals. */
export type CrmApp = "contacts" | "crm";
export type CrmScreenProps = WorkspaceScreenProps & { app: CrmApp };

type ContactsSection = "contacts" | "companies";
const contactSections = [
  { value: "contacts", label: "People" },
  { value: "companies", label: "Companies" },
] as const satisfies readonly { value: ContactsSection; label: string }[];

/** The route's `section` names people as the web does. */
function sectionFor(param: string | undefined): ContactsSection {
  return param === "companies" ? "companies" : "contacts";
}

const byName =
  <T,>(name: (row: T) => string) =>
  (a: T, b: T) =>
    name(a).localeCompare(name(b));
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
const createLabels: Record<ContactsSection, string> = {
  contacts: "New contact",
  companies: "New company",
};

export function CrmScreen({ organizationId, onOpenRecord, app }: CrmScreenProps) {
  if (app === "crm") return <CrmApp organizationId={organizationId} onOpenRecord={onOpenRecord} />;
  return <ContactsScreen organizationId={organizationId} onOpenRecord={onOpenRecord} />;
}

/** Contacts: people and companies. */
function ContactsScreen({ organizationId, onOpenRecord }: WorkspaceScreenProps) {
  const scope = useRecordScope(organizationId);
  const apps = useWorkspaceApps(scope);
  const admin = useOrganizationAdmin(organizationId);
  const params = useLocalSearchParams<{ section?: string }>();
  const current = sectionFor(firstParam(params.section));
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  if (apps.query.isPending) return <LoadingRows label="Loading contacts" />;
  const props = {
    scope,
    archived,
    onOpenRecord,
    creating,
    onCreateClose: () => setCreating(false),
    // People and companies archive with or without the CRM app, as the server allows.
    filters: (
      <>
        <FilterBar
          label="Record filters"
          fields={[recordsField]}
          value={{ records: [archived ? "archived" : "active"] }}
          onChange={(next) => setArchived(next.records[0] === "archived")}
        />
        {archived ? <Notice icon={Archive}>Showing archived records.</Notice> : null}
      </>
    ),
  };
  return (
    <View className="flex-1 bg-surface" testID="crm-screen">
      <ListToolbar title="Contacts">
        {admin.allowed ? (
          <Button
            variant="ghost"
            size="icon"
            onPress={() => setExporting(true)}
            accessibilityLabel={`Export ${current}`}
          >
            <Icon as={Download} className="size-5 text-foreground" />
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
        label="Contacts section"
        value={current}
        onChange={(next) => {
          router.setParams({ section: next === "contacts" ? "people" : next });
          setArchived(false);
        }}
        options={contactSections}
      />
      {apps.query.isError ? (
        <ErrorState
          compact
          error={apps.query.error}
          noun="workspace apps"
          onRetry={() => void apps.query.refetch()}
        />
      ) : null}
      {current === "contacts" ? <ContactList {...props} /> : <CompanyList {...props} />}
      {exporting && admin.allowed ? (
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
