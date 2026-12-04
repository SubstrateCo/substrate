import { useNavigate } from "@tanstack/react-router";

import { CrmRecordSheet } from "./crm-record-sheet";
import { DealPipelineLoading } from "./deals/deal-pipeline";
import { RecordPipeline } from "./deals/record-pipeline";
import { CrmSettings } from "./settings/crm-settings";
import { PageContent, PageLayout, SectionSidebar } from "@/components/layout/page-layout";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { RecordCollection } from "@/components/records/collection/record-collection";
import type { RecordCollectionFilters } from "@/components/records/collection/record-collection-search";
import type { CrmSection } from "@/components/records/record-kinds";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { Handshake, Settings } from "lucide-react";

const sections = [
  { value: "deals", label: "Deals", icon: Handshake },
  { value: "settings", label: "Settings", icon: Settings },
] as const;

export function CrmWorkspace({
  section = "deals",
  recordId,
  filters,
}: {
  section?: CrmSection;
  recordId?: string;
  filters: RecordCollectionFilters;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/crm/" });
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
            filters={filters}
            onFiltersChange={(next) =>
              void navigate({
                search: (previous) => ({ ...previous, ...next }),
                replace: true,
                resetScroll: false,
              })
            }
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
