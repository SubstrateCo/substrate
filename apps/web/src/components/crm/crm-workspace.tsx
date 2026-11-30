import { useNavigate } from "@tanstack/react-router";

import { useEffect, type ReactNode } from "react";

import { CrmRecordSheet } from "./crm-record-sheet";
import { DealPipelineLoading } from "./deals/deal-pipeline";
import { RecordPipeline } from "./deals/record-pipeline";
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
import type { CrmSection } from "@/components/records/record-kinds";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { Handshake, Settings } from "lucide-react";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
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
  const section = requestedSection ?? "deals";
  const navigate = useNavigate({ from: "/crm/" });
  useEffect(() => {
    if (!requestedSection)
      void navigate({
        to: "/crm",
        search: (previous) => ({ ...previous, section }),
        replace: true,
        resetScroll: false,
      });
  }, [navigate, requestedSection, section]);
  const dismiss = usePanelReturn();
  const collection = section === "deals";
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
        {section === "settings" ? (
          <CrmSettings />
        ) : (
          <RecordCollection
            kind="deals"
            renderMobileHeader={renderMobileHeader}
            renderPipeline={renderPipeline}
            pipelineLoading={<DealPipelineLoading />}
          />
        )}
      </PageContent>
      <CrmRecordSheet
        record={section === "deals" && recordId ? { kind: "deal", entityId: recordId } : null}
        onClose={() => dismiss({ recordId: undefined })}
      />
    </PageLayout>
  );
}

const renderPipeline = (props: Parameters<typeof RecordPipeline>[0]) => (
  <RecordPipeline {...props} />
);
