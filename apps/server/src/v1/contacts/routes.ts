import { contactFromMessage } from "@substrate/contracts/contacts/from-message";
import {
  companyWrite,
  contactsList,
  contactsRecord,
  contactWrite,
} from "@substrate/contracts/contacts/input";
import { contactRecordWrite, contactTimeline } from "@substrate/contracts/contacts/records";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { ContactsService } from "./service";
import { Hono } from "hono";

export function createContactsRoutes(service: ContactsService, scopes: Scopes) {
  return new Hono<ScopeEnv>()
    .get("/", v("query", contactsList), scopes.workspace("query"), async (c) =>
      respond(c, await service.list(c.var.scope, c.req.valid("query"))),
    )
    .get("/record", v("query", contactsRecord), scopes.workspace("query"), async (c) =>
      respond(c, await service.get(c.var.scope, c.req.valid("query").entityId)),
    )
    .get("/timeline", v("query", contactTimeline), scopes.workspace("query"), async (c) =>
      respond(c, await service.timeline(c.var.scope, c.req.valid("query"))),
    )
    .get("/follow-ups", v("query", contactsRecord), scopes.workspace("query"), async (c) =>
      respond(c, await service.followUps(c.var.scope, c.req.valid("query").entityId)),
    )
    .post("/follow-ups", v("json", contactRecordWrite), scopes.workspace("json"), async (c) =>
      respond(c, await service.createFollowUp(c.var.scope, c.req.valid("json"))),
    )
    .post("/from-message", v("json", contactFromMessage), scopes.workspace("json"), async (c) =>
      respond(c, await service.fromMessage(c.var.scope, c.req.valid("json"))),
    )
    .post("/mutations", v("json", contactWrite), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutate(c.var.scope, c.req.valid("json"))),
    )
    .get("/companies", v("query", contactsList), scopes.workspace("query"), async (c) =>
      respond(c, await service.listCompanies(c.var.scope, c.req.valid("query"))),
    )
    .get("/company", v("query", contactsRecord), scopes.workspace("query"), async (c) =>
      respond(c, await service.getCompany(c.var.scope, c.req.valid("query").entityId)),
    )
    .post("/companies/mutations", v("json", companyWrite), scopes.workspace("json"), async (c) =>
      respond(c, await service.mutateCompany(c.var.scope, c.req.valid("json"))),
    );
}
