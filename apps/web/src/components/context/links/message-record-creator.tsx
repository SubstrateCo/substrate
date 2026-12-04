import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { MessageRecordEditor } from "./message-record-editor";
import { messageRecordSections } from "./message-record-kinds";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { CrmResourceFallback } from "@/components/records/record-resource-state";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { directoryLink } from "@/lib/navigation/record-links";
import { useCreateCrmFromMessage } from "@/queries/context/crm-from-message";
import { crmSettingsOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { Handshake } from "lucide-react";
import { toast } from "sonner";

export function MessageRecordCreator({
  messageId,
  kind,
  onClose,
  onCreated,
}: {
  messageId: string;
  kind: keyof typeof messageRecordSections;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [requestId] = useState(() => crypto.randomUUID());
  const navigate = useNavigate();
  const create = useCreateCrmFromMessage(organizationId);
  const { pipeline, stages } = useActiveStages(organizationId, kind === "deal");
  const settings = useQuery({ ...crmSettingsOptions(organizationId), enabled: kind === "deal" });
  const loading = pipeline.isPending || settings.isPending;
  const error = pipeline.error ?? settings.error;
  if (kind === "deal" && (loading || error || !stages.length))
    return (
      <ConfirmDialog
        title="Create deal from this message"
        description="Choose an active CRM stage and use the workspace currency default."
        onClose={onClose}
      >
        {loading || error ? (
          <CrmResourceFallback
            compact
            pending={loading}
            error={error}
            onRetry={() => {
              void pipeline.refetch();
              void settings.refetch();
            }}
          />
        ) : (
          <ContentNotice
            icon={Handshake}
            title="No active stages"
            description="Add an active stage in CRM settings before creating a deal."
          />
        )}
      </ConfirmDialog>
    );
  return (
    <MessageRecordEditor
      kind={messageRecordSections[kind]}
      defaultCurrency={settings.data?.defaultCurrency}
      pending={create.isPending}
      error={create.error}
      onClose={onClose}
      onConfirm={(draft) =>
        create.mutate(
          { messageId, requestId, draft },
          {
            onSuccess: (result) => {
              const target = directoryLink(
                organizationId,
                messageRecordSections[result.entityType],
                result.entityId,
              );
              toast.success(`Created ${kind} with message provenance.`, {
                action: { label: `Open ${kind}`, onClick: () => void navigate(target) },
              });
              onCreated();
            },
          },
        )
      }
    />
  );
}
