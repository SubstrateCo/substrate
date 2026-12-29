import { useNavigate } from "@tanstack/react-router";

import { CompanyDetail } from "./company-detail";
import { ContactCollection } from "./contact-collection";
import { ContactDetail } from "./contact-detail";
import { ContactDetailPane } from "./contact-detail-pane";
import type { RecordCollectionFilters } from "@/components/contacts/records/collection/record-collection-search";
import { ContentNotice } from "@/components/feedback/content-notice";
import { PageContent } from "@/components/layout/page-layout";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { ContactsSection } from "@/lib/contacts/sections";
import { Building2, Contact } from "lucide-react";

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
  const desktop = useMinWidth("md");
  const close = () => dismiss({ recordId: undefined });
  const { label, Detail, kind, icon } =
    section === "companies"
      ? ({ label: "Company", Detail: CompanyDetail, kind: "companies", icon: Building2 } as const)
      : ({ label: "Contact", Detail: ContactDetail, kind: "contacts", icon: Contact } as const);
  const detail = recordId && <Detail key={recordId} entityId={recordId} />;
  return (
    <PageContent>
      <div className="flex min-h-0 flex-1">
        <div
          key={section}
          className="flex min-h-0 w-full min-w-0 flex-col md:w-104 md:shrink-0 md:border-r"
        >
          <ContactCollection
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
        </div>
        {desktop ? (
          <section aria-label={`${label} details`} className="flex min-h-0 min-w-0 flex-1 flex-col">
            {recordId ? (
              <ContactDetailPane label={label} key={recordId} onClose={close}>
                {detail}
              </ContactDetailPane>
            ) : (
              <ContentNotice
                icon={icon}
                title={`Select a ${label.toLowerCase()}`}
                description="Choose a name in the list to see the details."
              />
            )}
          </section>
        ) : (
          <PageSheet
            label={label}
            open={!!recordId}
            onOpenChange={(open) => {
              if (!open) close();
            }}
          >
            {detail}
          </PageSheet>
        )}
      </div>
    </PageContent>
  );
}
