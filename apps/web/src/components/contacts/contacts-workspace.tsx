import { useNavigate } from "@tanstack/react-router";

import { CompanyDetail } from "./company-detail";
import { ContactDetail } from "./contact-detail";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { RecordCollection } from "@/components/records/collection/record-collection";
import type { RecordCollectionFilters } from "@/components/records/collection/record-collection-search";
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
      <RecordCollection
        key={section}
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
