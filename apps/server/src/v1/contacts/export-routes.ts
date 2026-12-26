import { contactsExport } from "@substrate/contracts/contacts/records";

import type { Endpoints } from "../../shared/endpoint";
import { exportResponse } from "../../shared/export/export";
import { respond, v } from "../../shared/http";
import { exportContacts } from "./export";
import { Hono } from "hono";

export function createContactsExportRoutes(ep: Endpoints) {
  return new Hono().get(
    "/export",
    v("query", contactsExport),
    ep.scopes.workspace("query"),
    async (c) => {
      const input = c.req.valid("query");
      const result = await exportContacts(c.var.scope, input);
      if (!result.success) return respond(c, result);
      return exportResponse(c, result.data, input.format ?? "csv", input.kind);
    },
  );
}
