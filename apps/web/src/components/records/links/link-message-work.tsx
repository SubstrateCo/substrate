import { contextEntityTypes } from "@substrate/contracts/context/input";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { createCrmFromMessage } from "@/api/context/crm-from-message";
import { messageRecordInput, type MessageRecordDraft } from "@/api/context/crm-from-message-input";
import { RecordEditor } from "@/components/crm-records/changes/record-editor";
import { singularLabels, type CrmKind } from "@/components/crm-records/record-kinds";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { RecordPicker, type RecordChoice } from "@/components/records/record-picker";
import { RecordResourceFallback } from "@/components/records/record-resource-state";
import { Button } from "@/components/ui/button";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { directoryLink } from "@/lib/navigation/record-links";
import { useAttachMessageWork } from "@/queries/context/link-mutations";
import { crmSettingsOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { invalidateRecord } from "@/queries/records/invalidation";
import { Handshake, Plus } from "lucide-react";
import { toast } from "sonner";

const messageRecordSections = {
  company: "companies",
  contact: "contacts",
  deal: "deals",
} as const;

const messageCreationKinds = contextEntityTypes.filter(
  (kind): kind is keyof typeof messageRecordSections => Object.hasOwn(messageRecordSections, kind),
);

export function LinkMessageWork({
  messageId,
  linkedIds,
  onClose,
  onRestoreFocus,
}: {
  messageId: string;
  linkedIds: string[];
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const kinds = contextEntityTypes.filter((kind) => apps.entityEnabled(kind));
  const [creating, setCreating] = useState<keyof typeof messageRecordSections | null>(null);
  const [chosen, setChosen] = useState<RecordChoice[]>([]);
  const selected = chosen.filter(
    (item) => kinds.includes(item.kind) && !linkedIds.includes(item.id),
  );
  const attach = useAttachMessageWork<RecordChoice>(organizationId, messageId);
  if (creating && apps.entityEnabled(creating))
    return (
      <MessageRecordCreator
        key={`${organizationId}:${messageId}:${creating}`}
        messageId={messageId}
        kind={creating}
        onClose={() => setCreating(null)}
        onCreated={onClose}
      />
    );
  return (
    <FormDialog
      title="Link existing records"
      description="Choose records to attach to this message. Linking does not share either side or publish the message to record readers."
      saveLabel={selected.length > 1 ? `Link ${selected.length} items` : "Link item"}
      pending={attach.isPending}
      disabled={!selected.length}
      error={attach.error}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() =>
        attach.mutate(selected, {
          onSuccess: (failures) => {
            setChosen(failures.map(({ item }) => item));
            if (!failures.length) {
              toast.success(
                selected.length === 1 ? "Linked 1 item." : `Linked ${selected.length} items.`,
              );
              onClose();
            } else {
              toast.error(
                actionErrorMessage(
                  failures[0]!.error,
                  "Couldn’t link all selected records. Successful links were kept; retry the remaining selection.",
                ),
              );
            }
          },
        })
      }
    >
      <RecordPicker
        label="Records"
        kinds={kinds}
        multiple
        editable
        value={selected}
        onChange={setChosen}
        excludeIds={linkedIds}
        disabled={attach.isPending}
      >
        <div className="flex flex-wrap gap-2 p-2">
          {messageCreationKinds
            .filter((kind) => apps.entityEnabled(kind))
            .map((kind) => (
              <Button
                key={kind}
                type="button"
                variant="outline"
                size="sm"
                disabled={attach.isPending}
                onClick={() => setCreating(kind)}
              >
                <Plus aria-hidden="true" />
                Create {kind} from this message
              </Button>
            ))}
        </div>
      </RecordPicker>
    </FormDialog>
  );
}

function MessageRecordCreator({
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
  const client = useQueryClient();
  const create = useMutation({
    mutationFn: (draft: MessageRecordDraft) =>
      createCrmFromMessage({ data: messageRecordInput(messageId, requestId, draft) }),
    onSuccess: (record) =>
      invalidateRecord(client, organizationId, record.entityType, record.entityId),
  });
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
          <RecordResourceFallback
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
        create.mutate(draft, {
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
        })
      }
    />
  );
}

function MessageRecordEditor({
  kind,
  defaultCurrency,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  kind: CrmKind;
  defaultCurrency?: string | null;
  pending: boolean;
  error: Error | null;
  onConfirm: (draft: MessageRecordDraft) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<MessageRecordDraft | null>(null);
  const singular = singularLabels[kind];
  if (draft)
    return (
      <ConfirmDialog
        title={`Create ${singular} from this message?`}
        description="The fields you entered become visible to this record’s readers. They can remain visible after the message is restricted or deleted. The private message stays separately restricted. Creating the record saves a source reference; removing a discussion association does not remove that provenance."
        confirmLabel={`Create ${singular} and save source`}
        pending={pending}
        error={error}
        errorDescription="Couldn’t create this record from the message. Check your access and try again."
        onConfirm={() => onConfirm(draft)}
        onClose={onClose}
      />
    );
  return (
    <RecordEditor
      kind={kind}
      defaultCurrency={defaultCurrency}
      pending={pending}
      error={error}
      onClose={onClose}
      onSubmit={(write) => {
        if (
          write.action === "createCompany" ||
          write.action === "createContact" ||
          write.action === "createDeal"
        )
          setDraft(write);
      }}
    />
  );
}
