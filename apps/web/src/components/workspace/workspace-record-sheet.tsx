import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { ContactDetail } from "@/components/contacts/contact-detail";
import { InteractionDetail } from "@/components/interactions/interaction-detail";
import { PageSheet } from "@/components/layout/page-sheet";
import { PageSheetSuspendedContext } from "@/components/layout/page-sheet-context";
import { usePanelReturn } from "@/components/layout/use-panel-return";

type SheetRecord = { kind: "interaction"; id: string } | { kind: "contact"; id: string };

const sheetLabels = { interaction: "Interaction", contact: "Contact" } as const;

function sheetRecord(contactId?: string, interactionId?: string): SheetRecord | null {
  if (interactionId) return { kind: "interaction", id: interactionId };
  if (contactId) return { kind: "contact", id: contactId };
  return null;
}

export function WorkspaceRecordSheet({
  contactId,
  interactionId,
  children,
}: {
  contactId?: string;
  interactionId?: string;
  children: ReactNode;
}) {
  const dismiss = usePanelReturn();
  const record = sheetRecord(contactId, interactionId);
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <PageSheetSuspendedContext.Provider value={!!record}>
        {children}
      </PageSheetSuspendedContext.Provider>
      <PageSheet
        open={!!record}
        label={sheetLabels[record?.kind ?? "contact"]}
        onOpenChange={(next) => {
          if (!next)
            dismiss(
              record?.kind === "interaction"
                ? { interactionId: undefined }
                : { contactId: undefined },
            );
        }}
      >
        {record && <RecordSheetContent record={record} />}
      </PageSheet>
    </div>
  );
}

function RecordSheetContent({ record }: { record: SheetRecord }) {
  if (record.kind === "contact") return <ContactDetail key={record.id} entityId={record.id} />;
  return (
    <InteractionDetail
      key={record.id}
      entityId={record.id}
      renderContact={(contact) => <ContactNameLink contact={contact} />}
    />
  );
}

function ContactNameLink({ contact }: { contact: { entityId: string; name: string } }) {
  return (
    <Link
      to="."
      search={(previous) => ({
        ...previous,
        contactId: contact.entityId,
        interactionId: undefined,
      })}
      resetScroll={false}
      className="min-w-0 truncate underline-offset-4 hover:underline"
    >
      {contact.name}
    </Link>
  );
}
