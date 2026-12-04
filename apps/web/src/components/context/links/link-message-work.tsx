import { contextEntityTypes } from "@substrate/contracts/context/input";

import { useState } from "react";

import { LinkMessageWork as LinkMessageWorkView } from "./link-message-work-view";
import { MessageRecordCreator } from "./message-record-creator";
import { messageCreationKinds, type messageRecordSections } from "./message-record-kinds";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import type { RecordChoice } from "@/components/records/record-picker";
import { Button } from "@/components/ui/button";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useAttachMessageWork } from "@/queries/context/link-mutations";
import { Plus } from "lucide-react";
import { toast } from "sonner";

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
    <LinkMessageWorkView
      kinds={kinds}
      selected={selected}
      onSelection={setChosen}
      linkedIds={linkedIds}
      pending={attach.isPending}
      error={attach.error}
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onLink={(items) =>
        attach.mutate(items, {
          onSuccess: (failures) => {
            setChosen(failures.map(({ item }) => item));
            if (!failures.length) {
              toast.success(
                items.length === 1 ? "Linked 1 item." : `Linked ${items.length} items.`,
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
      createActions={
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
      }
    />
  );
}
