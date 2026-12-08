import type { CrmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { Link } from "@tanstack/react-router";

import { useRef, type ReactNode } from "react";

import {
  useRecordManagement,
  type RecordTool,
  type ResponsibleRecord,
} from "../management/record-management";
import { RecordResponsible } from "../management/record-responsible";
import { singularLabels, type CrmKind } from "../record-kinds";
import { BackLink } from "@/components/layout/page-header";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordActionsMenu,
  RecordDetailLayout,
  RecordDetailLoading as DetailLoading,
  RecordProperties,
} from "@/components/records/detail/record-detail-layout";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { directoryLink } from "@/lib/navigation/record-links";
import type { RecordPanelType } from "@/lib/records/panel-sections";
import { Archive, RotateCcw } from "lucide-react";

export function RecordDetailView({
  entityId,
  kind,
  name,
  subtitle,
  summary,
  archived,
  capabilities,
  ownerRecord,
  onEdit,
  onArchive,
  children,
  tools: featureTools = [],
  properties,
}: {
  entityId: string;
  kind: CrmKind;
  name: string;
  /** One line under the name that places the record, such as a contact's role and company. */
  subtitle?: ReactNode;
  summary?: string | null;
  archived: boolean;
  capabilities: CrmRecordCapabilities;
  ownerRecord?: ResponsibleRecord;
  onEdit: () => void;
  onArchive: () => void;
  children: ReactNode;
  tools?: RecordTool[];
  properties?: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const management = useRecordManagement({
    entityId,
    name,
    noun: singularLabels[kind],
    capabilities,
    record: ownerRecord,
    enabled: kind === "deals",
    onRestoreFocus: () => menuTrigger.current?.focus(),
  });
  const { canArchive, canEdit } = capabilities;
  const archive: RecordTool | null = canArchive
    ? {
        label: archived ? "Restore" : "Archive",
        icon: archived ? <RotateCcw aria-hidden="true" /> : <Archive aria-hidden="true" />,
        onSelect: onArchive,
      }
    : null;
  return (
    <>
      <RecordDetailLayout
        panel={panelTypes[kind]}
        tools={{
          edit: canArchive ? { onEdit, disabled: !canEdit } : undefined,
          menu: (
            <RecordActionsMenu
              triggerRef={menuTrigger}
              tools={[...management.tools, ...featureTools]}
              archive={archive}
            />
          ),
        }}
        back={
          kind === "deals" && (
            <BackLink>
              <Link {...directoryLink(organizationId, kind)}>Back to {kind}</Link>
            </BackLink>
          )
        }
        name={name}
        archived={archived}
        summary={
          <>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
            <RecordDescription description={summary} />
          </>
        }
        properties={
          properties && (
            <RecordProperties>
              {ownerRecord && <RecordResponsible actorEntityId={ownerRecord.ownerActorEntityId} />}
              {properties}
            </RecordProperties>
          )
        }
      >
        {children}
      </RecordDetailLayout>
      {management.dialogs}
    </>
  );
}

const panelTypes: Record<CrmKind, RecordPanelType> = {
  contacts: "contact",
  companies: "company",
  deals: "deal",
};

export function RecordDetailLoading({ kind }: { kind: CrmKind }) {
  return <DetailLoading label={kind} />;
}
