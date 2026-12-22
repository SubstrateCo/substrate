import { useNavigate } from "@tanstack/react-router";

import { CompanyDetail } from "./company-detail";
import { ContactCollection } from "./contact-collection";
import { ContactDetail } from "./contact-detail";
import type { RecordCollectionFilters } from "@/components/contacts/records/collection/record-collection-search";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import type { ContactsSection } from "@/lib/contacts/sections";

export function ContactsWorkspace({
  section = "people",
  recordId,
  filters,
}: {
  section?: ContactsSection;
  recordId?: string;
  filters: RecordCollectionFilters;
}) {
  const navigate = useNavigate({ from: "/contacts/" });
  const dismiss = usePanelReturn();
  const companies = section === "companies";
  return (
    <>
      <ContactCollection
        kind={companies ? "companies" : "contacts"}
        filters={filters}
        onFiltersChange={(next) =>
          void navigate({
            search: (previous) => ({ ...previous, ...next }),
            replace: true,
            resetScroll: false,
          })
        }
      />
      <PageSheet
        open={!!recordId}
        label={companies ? "Company" : "Contact"}
        onOpenChange={(open) => {
          if (!open) dismiss({ recordId: undefined });
        }}
      >
        {recordId &&
          (companies ? (
            <CompanyDetail key={recordId} entityId={recordId} />
          ) : (
            <ContactDetail key={recordId} entityId={recordId} />
          ))}
      </PageSheet>
    </>
  );
}
