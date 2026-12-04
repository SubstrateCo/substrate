import { useNavigate } from "@tanstack/react-router";

import { CompanyDetail } from "./company-detail";
import { ContactDetail } from "./contact-detail";
import { PageContent, PageLayout, SectionSidebar } from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { RecordCollection } from "@/components/records/collection/record-collection";
import type { RecordCollectionFilters } from "@/components/records/collection/record-collection-search";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { Building2, Users } from "lucide-react";

type ContactsSection = "people" | "companies";

const sections = [
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

export function ContactsWorkspace({
  section = "people",
  recordId,
  filters,
}: {
  section?: ContactsSection;
  recordId?: string;
  filters: RecordCollectionFilters;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/contacts/" });
  const dismiss = usePanelReturn();
  const link = (value: ContactsSection) => ({
    to: "/contacts" as const,
    search: { workspaceId: organizationId, section: value },
  });
  const companies = section === "companies";
  return (
    <PageLayout id="contacts" aria-label="Contacts">
      <SectionSidebar
        title="Contacts"
        items={sections.map(({ value, label, icon }) => ({
          key: value,
          label,
          icon,
          link: link(value),
          current: section === value,
        }))}
      />
      <PageContent className="@container">
        <RecordCollection
          key={section}
          kind={companies ? "companies" : "contacts"}
          filters={filters}
          onFiltersChange={(next) =>
            void navigate({
              search: (previous) => ({ ...previous, ...next }),
              replace: true,
              resetScroll: false,
            })
          }
        />
      </PageContent>
      <PageSheet
        open={!!recordId}
        label={companies ? "Company" : "Contact"}
        onOpenChange={(open) => {
          if (!open) dismiss({ recordId: undefined });
        }}
      >
        {recordId &&
          (companies ? (
            <CompanyDetail key={recordId} entityId={recordId} />
          ) : (
            <ContactDetail key={recordId} entityId={recordId} />
          ))}
      </PageSheet>
    </PageLayout>
  );
}
