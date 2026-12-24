import type { ContactsExport } from "@substrate/contracts/contacts/records";

import type { RepositoryContext } from "../../core/repository-context";
import { PermissionRequiredError } from "../../errors";
import { readExtensionSchema } from "../objects/extensions/catalog";
import { createFollowUp, followUps } from "./follow-ups";
import { timeline } from "./timeline";

export function contactRecordsRepository(context: RepositoryContext) {
  return {
    timeline: (id: string, options?: Parameters<typeof timeline>[2]) =>
      timeline(context, id, options),
    createFollowUp: (input: Parameters<typeof createFollowUp>[1]) => createFollowUp(context, input),
    followUps: (id: string) => followUps(context, id),
    async requireExportAccess(kind?: ContactsExport["kind"]) {
      if (!(await context.isOrganizationAdmin()))
        throw new PermissionRequiredError(
          "Organization owner or admin access is required to export contacts and companies.",
        );
      return kind === "companies"
        ? (await readExtensionSchema(context, "company")).retiredFieldIds
        : [];
    },
  };
}
