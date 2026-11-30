import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { CompanyDetail } from "./company-detail";
import { ContactDetail } from "./contact-detail";
import { PageContent, PageLayout, SectionSidebar } from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/page-sheet";
import { usePanelReturn } from "@/components/layout/use-panel-return";
import { RecordCollection } from "@/components/records/record-collection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences } from "@/lib/device-preferences";
import { Building2, Users } from "lucide-react";

type ContactsSection = "people" | "companies";

const sections = [
  { value: "people", label: "People", icon: Users },
  { value: "companies", label: "Companies", icon: Building2 },
] as const;

export function ContactsWorkspace({
  section: requestedSection,
  recordId,
}: {
  section?: ContactsSection;
  recordId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const [lastSection] = useState(preferences.contactsSection.read);
  const section = requestedSection ?? lastSection;
  const navigate = useNavigate({ from: "/contacts/" });
  const dismiss = usePanelReturn();
  useEffect(() => {
    if (!requestedSection)
      void navigate({
        to: "/contacts",
        search: (previous) => ({ ...previous, section }),
        replace: true,
        resetScroll: false,
      });
    else preferences.contactsSection.write(requestedSection);
  }, [navigate, requestedSection, section]);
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
        <RecordCollection key={section} kind={companies ? "companies" : "contacts"} />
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
