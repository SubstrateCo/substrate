import { AccountDetail } from "./account-detail";
import { CrmRecordSheet } from "./crm-record-sheet";
import type { CrmSection } from "./crm-types";
import { CrmSettings } from "./settings/crm-settings";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  SidebarNav,
} from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/use-panel-return";
import { RecordCollection } from "@/components/records/record-collection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences } from "@/lib/device-preferences";
import { Building2, Handshake, Settings } from "lucide-react";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
  { value: "accounts", label: "Accounts", icon: Building2 },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

export function CrmWorkspace({
  section: requestedSection,
  recordId,
}: {
  section?: CrmSection;
  recordId?: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const [lastSection] = useState(preferences.crmSection.read);
  const section = requestedSection ?? lastSection;
  const navigate = useNavigate({ from: "/crm/" });
  const dismiss = usePanelReturn();
  useEffect(() => {
    if (!requestedSection)
      void navigate({
        to: "/crm",
        search: (previous) => ({ ...previous, section }),
        replace: true,
        resetScroll: false,
      });
    // Settings is a place to visit, not one to reopen the app on.
    else if (requestedSection !== "settings") preferences.crmSection.write(requestedSection);
  }, [navigate, requestedSection, section]);
  const collection = section !== "settings" && (section === "deals" || !recordId);
  const renderMobileHeader = (actions?: ReactNode) => (
    <MobileSectionNav
      label="CRM sections"
      current={sections.find((item) => item.value === section)!.label}
      actions={actions}
      items={sections.map(({ value, label, icon: Icon }) => ({
        key: value,
        label,
        icon: <Icon aria-hidden="true" />,
        link: { to: "/crm", search: { workspaceId: organizationId, section: value } },
        current: section === value,
      }))}
    />
  );
  return (
    <PageLayout id="crm" aria-label="CRM workspace">
      <PageSidebar aria-label="CRM" mobileNavigation={collection ? [] : renderMobileHeader()}>
        <PageSidebarHeader title="CRM" />
        <PageSidebarContent>
          <SidebarNav
            label="CRM"
            items={sections.map(({ value, label, icon }) => ({
              key: value,
              label,
              icon,
              link: { to: "/crm", search: { workspaceId: organizationId, section: value } },
              current: section === value,
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent className="@container">
        <CrmContent section={section} recordId={recordId} renderMobileHeader={renderMobileHeader} />
      </PageContent>
      <CrmRecordSheet
        record={section === "deals" && recordId ? { kind: "deal", entityId: recordId } : null}
        onClose={() => dismiss({ recordId: undefined })}
      />
    </PageLayout>
  );
}

function CrmContent({
  section,
  recordId,
  renderMobileHeader,
}: {
  section: CrmSection;
  recordId?: string;
  renderMobileHeader: (actions: ReactNode) => ReactNode;
}) {
  if (section === "settings") return <CrmSettings />;
  if (section === "deals" || !recordId)
    return (
      <RecordCollection key={section} kind={section} renderMobileHeader={renderMobileHeader} />
    );
  return <AccountDetail key={recordId} entityId={recordId} />;
}
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState, type ReactNode } from "react";
