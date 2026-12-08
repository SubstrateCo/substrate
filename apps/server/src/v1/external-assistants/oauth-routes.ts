import {
  externalAssistantConsentDecision,
  externalAssistantConsentInput,
  externalAssistantIdInput,
} from "@substrate/contracts/external-assistants";
import { publicFailure } from "@substrate/contracts/result";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { IdentityScope } from "../../shared/scope/types";
import type { ExternalAssistantOAuthService } from "./oauth-service";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

/**
 * The sign-in page's check of a signed request, for anyone, then the consent page's API, for the
 * signed-in user in any workspace they belong to: the page opens
 * from the assistant's provider in a plain browser, where another workspace may be active. The
 * owner's Disconnect is a setting of the active workspace.
 */
export function createExternalAssistantOAuthRoutes(
  service: ExternalAssistantOAuthService,
  scopes: Scopes,
) {
  return new Hono<ScopeEnv<IdentityScope>>()
    .post(
      "/request-status",
      // Public, for the sign-in page before anyone signs in. Small input only: the schema caps
      // the request at 8,192 characters, and the body cannot be larger than that leaves room for.
      bodyLimit({
        maxSize: 16 * 1024,
        onError: (c) =>
          respond(c, publicFailure("PAYLOAD_TOO_LARGE", "Request body is too large.")),
      }),
      v("json", externalAssistantConsentInput),
      async (c) => respond(c, await service.requestStatus(c.req.valid("json").oauthQuery)),
    )
    .post(
      "/consent-context",
      v("json", externalAssistantConsentInput),
      scopes.identity(),
      async (c) => respond(c, await service.context(c.var.scope, c.req.valid("json").oauthQuery)),
    )
    .post("/consent", v("json", externalAssistantConsentDecision), scopes.identity(), async (c) =>
      respond(c, await service.decide(c.var.scope, c.req.valid("json"), c.req.raw.headers)),
    )
    .route(
      "/",
      new Hono<ScopeEnv>().post(
        "/disconnect",
        v("json", externalAssistantIdInput),
        scopes.workspace(),
        async (c) => respond(c, await service.disconnect(c.var.scope, c.req.valid("json").id)),
      ),
    );
}
