import { contactRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useRecordFields } from "./records/use-record-fields";
import { RecordDetail } from "@/components/contacts/records/detail/record-detail";
import {
  useRecordDetail,
  useRollupReady,
} from "@/components/contacts/records/detail/use-record-detail";
import { NotSet, Property } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { companyOptions } from "@/queries/contacts/options";

/** A customer business. Every member reads and edits it, like a contact. */
export function CompanyDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(companyOptions(organizationId, entityId));
  const { read } = useRecordFields("company");
  const ready = useRollupReady(organizationId, entityId);
  const { data, fallback, detail } = useRecordDetail(
    "companies",
    organizationId,
    entityId,
    query,
    ready,
  );
  if (!data) return fallback;
  const { company, contacts, level } = data;
  const archived = !!company.archivedAt;
  const capabilities = contactRecordCapabilities({ level, archived });
  return (
    <RecordDetail
      {...detail}
      editor={{ kind: "companies", record: company }}
      name={company.name}
      summary={read("summary") ? company.summary : undefined}
      archived={archived}
      capabilities={capabilities}
      properties={
        (read("domain") || read("website")) && (
          <>
            {read("domain") && <Property label="Domain">{company.domain || <NotSet />}</Property>}
            {read("website") && (
              <Property label="Website">
                {company.website ? (
                  <DomainLink variant="quiet" href={company.website} overflow="truncate">
                    {company.website}
                  </DomainLink>
                ) : (
                  <NotSet />
                )}
              </Property>
            )}
          </>
        )
      }
    >
      <RelatedPanel
        entityId={entityId}
        show="structure"
        structureTitle="People"
        renderStructureDescription={(record) => {
          const entry = contacts.find(({ contact }) => contact.entityId === record.entityId);
          return (
            (entry &&
              [entry.affiliation.title, entry.affiliation.isPrimary ? "Primary company" : ""]
                .filter(Boolean)
                .join(" · ")) ||
            undefined
          );
        }}
      />
    </RecordDetail>
  );
}
