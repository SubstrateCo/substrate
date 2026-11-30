import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";

import { CompanyDetail } from "./company-detail";
import { ContactDetail } from "./contact-detail";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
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
  const renderMobileHeader = (actions?: ReactNode) => (
    <MobileSectionNav
      label="Contacts sections"
      current={sections.find((item) => item.value === section)!.label}
      actions={actions}
      items={sections.map(({ value, label, icon: Icon }) => ({
        key: value,
        label,
        icon: <Icon aria-hidden="true" />,
        link: link(value),
        current: section === value,
      }))}
    />
  );
  const companies = section === "companies";
  return (
    <PageLayout id="contacts" aria-label="Contacts">
      <PageSidebar aria-label="Contacts" mobileNavigation={[]}>
        <PageSidebarHeader title="Contacts" />
        <PageSidebarContent>
          <SidebarNav
            label="Contacts"
            items={sections.map(({ value, label, icon }) => ({
              key: value,
              label,
              icon,
              link: link(value),
              current: section === value,
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">
        <RecordCollection
          key={section}
          kind={companies ? "companies" : "contacts"}
          renderMobileHeader={renderMobileHeader}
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
