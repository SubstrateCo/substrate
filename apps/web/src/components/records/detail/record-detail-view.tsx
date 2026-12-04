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
import { Archive, RotateCcw } from "lucide-react";

export function RecordDetailView({
  entityId,
  kind,
  name,
  summary,
  archived,
  capabilities,
  ownerRecord,
  onEdit,
  onArchive,
  children,
  tools: featureTools = [],
  properties,
  notice,
}: {
  entityId: string;
  kind: CrmKind;
  name: string;
  summary?: string | null;
  archived: boolean;
  capabilities: CrmRecordCapabilities;
  ownerRecord?: ResponsibleRecord;
  onEdit: () => void;
  onArchive: () => void;
  children: ReactNode;
  tools?: RecordTool[];
  properties?: ReactNode;
  notice?: ReactNode;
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
        tools={{
          link: directoryLink(organizationId, kind, entityId),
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
        summary={<RecordDescription description={summary} />}
        properties={
          properties && (
            <RecordProperties>
              {ownerRecord && <RecordResponsible actorEntityId={ownerRecord.ownerActorEntityId} />}
              {properties}
            </RecordProperties>
          )
        }
        notice={notice}
      >
        {children}
      </RecordDetailLayout>
      {management.dialogs}
    </>
  );
}

export function RecordDetailLoading({ kind }: { kind: CrmKind }) {
  return <DetailLoading label={kind} />;
}
