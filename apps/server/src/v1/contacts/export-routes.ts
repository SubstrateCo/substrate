import { contactsExport } from "@substrate/contracts/contacts/records";

import { exportResponse } from "../../shared/export/export";
import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ContactsService } from "./service";
import { Hono } from "hono";

export function createContactsExportRoutes(service: ContactsService, scopes: Scopes) {
  return new Hono<ScopeEnv>().get(
    "/export",
    v("query", contactsExport),
    scopes.workspace("query"),
    async (c) => {
      const input = c.req.valid("query");
      const result = await service.export(c.var.scope, input);
      if (!result.success) return respond(c, result);
      return exportResponse(c, result.data, input.format ?? "csv", input.kind);
    },
  );
}
