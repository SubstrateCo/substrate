import type { CrmRecordKind } from "@substrate/contracts/crm/input";

import { useState } from "react";

import { CompanyForm } from "./companies/company-form";
import { DealForm } from "./deals/deal-form";
import { ContactForm } from "@/components/contacts/contact-form";
import type { MessageRecordDraft } from "@/features/records/crm/crm-management";
import { useCrmFromMessage } from "@/features/records/crm/crm-queries";
import { newRequestId } from "@/features/records/format";
import { useRecordScope } from "@/features/records/queries";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import type { RecordTarget } from "@/lib/navigation";

export type MessageToCrmSheetProps = {
  organizationId: string;
  messageId: string;
  kind: CrmRecordKind;
  onClose: () => void;
  onCreated: (target: RecordTarget) => void;
};

export function MessageToCrmSheet({
  organizationId,
  messageId,
  kind,
  onClose,
  onCreated,
}: MessageToCrmSheetProps) {
  const scope = useRecordScope(organizationId);
  const create = useCrmFromMessage(scope);
  const [requestId] = useState(newRequestId);
  const [draft, setDraft] = useState<MessageRecordDraft | null>(null);
  let form;
  if (kind === "company")
    form = (
      <CompanyForm
        pending={false}
        error={null}
        onClose={onClose}
        onSubmit={(fields) => setDraft({ kind: "company", fields })}
      />
    );
  else if (kind === "contact")
    form = (
      <ContactForm
        pending={false}
        error={null}
        onClose={onClose}
        onSubmit={(fields) => setDraft({ kind: "contact", fields })}
      />
    );
  else
    form = (
      <DealForm
        scope={scope}
        pending={false}
        error={null}
        onClose={onClose}
        onSubmit={(fields) => setDraft({ kind: "deal", fields })}
      />
    );
  return (
    <>
      {form}
      {draft ? (
        <ConfirmSheet
          title={`Create ${kind} from this message?`}
          description="The fields you entered become visible to this record's readers, and can stay visible after the message is restricted or deleted. The message itself stays restricted. The record keeps the message as its source."
          confirmLabel={`Create ${kind}`}
          pending={create.isPending}
          error={create.error}
          onCancel={() => {
            create.reset();
            setDraft(null);
          }}
          onConfirm={() =>
            create.mutate(
              { messageId, requestId, draft, consentToRecordAudience: true },
              {
                onSuccess: (result) => {
                  onClose();
                  onCreated({ kind: result.entityType, id: result.entityId });
                },
              },
            )
          }
        />
      ) : null}
    </>
  );
}
