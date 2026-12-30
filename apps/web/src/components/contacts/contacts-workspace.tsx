import { useNavigate } from "@tanstack/react-router";

import { CompanyDetail } from "./company-detail";
import { ContactCollection } from "./contact-collection";
import { ContactDetail } from "./contact-detail";
import type { RecordCollectionFilters } from "@/components/contacts/records/collection/record-collection-search";
import { PageContent } from "@/components/layout/page-layout";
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
  const { label, Detail, kind } =
    section === "companies"
      ? ({ label: "Company", Detail: CompanyDetail, kind: "companies" } as const)
      : ({ label: "Contact", Detail: ContactDetail, kind: "contacts" } as const);
  return (
    <PageContent>
      <ContactCollection
        key={section}
        kind={kind}
        selectedId={recordId}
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
        label={label}
        open={!!recordId}
        onOpenChange={(open) => {
          if (!open) dismiss({ recordId: undefined });
        }}
      >
        {recordId && <Detail key={recordId} entityId={recordId} />}
      </PageSheet>
    </PageContent>
  );
}
