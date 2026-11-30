import { useNavigate } from "@tanstack/react-router";

import { useEffect } from "react";

import { CrmRecordSheet } from "./crm-record-sheet";
import { DealPipelineLoading } from "./deals/deal-pipeline";
import { RecordPipeline } from "./deals/record-pipeline";
import { CrmSettings } from "./settings/crm-settings";
import { PageContent, PageLayout, SectionSidebar } from "@/components/layout/page-layout";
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
  return (
    <PageLayout id="crm" aria-label="CRM workspace">
      <SectionSidebar
        title="CRM"
        items={sections.map(({ value, label, icon }) => ({
          key: value,
          label,
          icon,
          link: { to: "/crm", search: { workspaceId: organizationId, section: value } },
          current: section === value,
        }))}
      />
      <PageContent className="@container">
        {section === "settings" ? (
          <CrmSettings />
        ) : (
          <RecordCollection
            kind="deals"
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
