import { compatibilityPath, compatibilityPolicy } from "@substrate/contracts/compatibility";
import { failure, publicFailure } from "@substrate/contracts/result";
import { signalPath } from "@substrate/database/external-assistants";
import { measureDatabaseWork } from "@substrate/database/trusted";

import { authBasePath, createDiscoveryRoutes, createIssuerDiscoveryRoutes } from "./auth/discovery";
import { createOAuthPageRoutes } from "./auth/oauth-pages";
import type { Auth } from "./auth/server";
import { createDesktopRoutes } from "./desktop/routes";
import { createExternalMcpRoutes } from "./mcp/endpoint";
import { createProductRoutes } from "./product-routes";
import type { Services } from "./services";
import type { CommittedPublisher } from "./shared/committed";
import { conditionalRead, requireCompatibleClient, respond } from "./shared/http";
import { trustedOrigin } from "./shared/origin/origin";
import { ingressLimit, rateFailure, type RateLimitEnv } from "./shared/rate-limit/http";
import { authRequest, type IpSource } from "./shared/rate-limit/identity";
import type { RateLimiter } from "./shared/rate-limit/types";
import type { Scopes } from "./shared/scope/scope";
import type { SecurityLog } from "./shared/security/events";
import { securityRequests } from "./shared/security/request";
import { ServiceError } from "./shared/service-result";
import { createSignalRoutes } from "./signals/route";
import { createStripeWebhookRoutes } from "./v1/billing/webhook-routes";
import { oauthCallbackHeaders } from "./v1/devices/relay/http";
import { createDeviceOAuthRoutes } from "./v1/devices/relay/oauth-routes";
import { createDeviceTunnelRoutes } from "./v1/devices/relay/tunnel-routes";
import { partytracksErrors } from "./v1/meetings/partytracks-http";
import { createOperatorRoutes } from "./v1/operator/routes";
import type { createRealtimeRoutes } from "./v1/realtime/routes";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { except } from "hono/combine";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { ExtractSchema } from "hono/types";

export interface AppDependencies {
  ready: () => Promise<boolean>;
  auth: Pick<Auth, "handler">;
  services: Services;
  scopes: Scopes;
  publish: CommittedPublisher;
  pushPublicKey?: string;
  trustedOrigins: string[];
  realtime?: Pick<ReturnType<typeof createRealtimeRoutes>, "app">;
  e2eSeed?: Hono;
  measureWork?: boolean;
  disableCompression?: boolean;
  rateLimiter: RateLimiter;
  clientIpSource?: IpSource;
  securityLog?: SecurityLog;
}

export function createApp({
  ready,
  auth,
  services,
  scopes,
  publish,
  pushPublicKey,
  trustedOrigins,
  realtime,
  e2eSeed,
  measureWork = false,
  disableCompression = false,
  rateLimiter,
  clientIpSource = "direct",
  securityLog,
}: AppDependencies) {
  const app = new Hono<RateLimitEnv>();
  app.use("*", securityRequests(clientIpSource, securityLog));
  app.use("/api/v1/devices/oauth/callback", async (c, next) => {
    for (const [key, value] of Object.entries(oauthCallbackHeaders)) c.header(key, value);
    await next();
  });
  if (e2eSeed) {
    app.route("/api/e2e", e2eSeed);
  }
  app.use(
    "/api/*",
    except(
      ["/api/v1/realtime", "/api/v1/devices/me/tunnel", `${authBasePath}/.well-known/*`],
      cors({
        origin: (origin) => (trustedOrigins.includes(origin) ? origin : undefined),
        credentials: true,
        allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        exposeHeaders: ["Retry-After", "X-Retry-After", "ETag", "X-Request-Id"],
      }),
    ),
  );
  app.use("/api/*", ingressLimit(rateLimiter, clientIpSource));
  app.use("/mcp/*", ingressLimit(rateLimiter, clientIpSource));
  app.use(`${signalPath}/*`, ingressLimit(rateLimiter, clientIpSource));
  // Upgrade handlers must run before response-mutating middleware. Hono owns routing;
  // Bun only receives its websocket callbacks in main.ts.
  if (realtime) {
    app.route("/api/v1", realtime.app);
  }
  app.route("/api/v1", createDeviceTunnelRoutes(services.devices));
  app.route("/api/v1", createDeviceOAuthRoutes(services.devices, scopes));
  if (measureWork) {
    app.use("/api/*", async (c, next) => {
      const started = performance.now();
      const measurement = await measureDatabaseWork(next);
      c.header("X-Substrate-DB-Statements", String(measurement.statements));
      c.header("X-Substrate-DB-Duration-Ms", measurement.durationMs.toFixed(3));
      // Ends when the response is ready, not when a streaming body is consumed.
      c.header("X-Substrate-Server-Duration-Ms", (performance.now() - started).toFixed(3));
    });
  }
  const products = createProductRoutes(services, scopes, publish, pushPublicKey);
  const wired = app.use(secureHeaders()).get("/health", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ status: "ok" });
  });
  wired.get("/ready", async (c) => {
    c.header("Cache-Control", "no-store");
    if (await ready().catch(() => false)) return c.json({ status: "ok" });
    return c.json({ status: "unavailable" }, 503);
  });
  // External assistants authenticate with an API key, never a cookie, so their MCP endpoint is
  // outside /api and its CORS, cookie and trusted-origin middleware. The renderer never calls it,
  // so it stays out of AppType.
  app.route("/mcp", createExternalMcpRoutes(services.externalMcp, rateLimiter));
  // OAuth discovery is public: registered before the /api middleware, so it gets `*` CORS without
  // credentials and keeps its own short cache lifetime.
  app.route("/.well-known", createDiscoveryRoutes(auth));
  app.route(`${authBasePath}/.well-known`, createIssuerDiscoveryRoutes(auth));
  // Where the OAuth provider sends the browser to sign in or consent; they forward to the web app.
  app.route("/oauth", createOAuthPageRoutes());
  // Signal URLs carry no credential and are checked by hooks, not browsers: also outside /api.
  app.route(signalPath, createSignalRoutes(services.signals));
  return (
    wired
      .get(compatibilityPath, (c) => {
        c.header("Cache-Control", "no-store");
        return c.json(compatibilityPolicy);
      })
      .use(
        "/api/v1/*",
        conditionalRead(disableCompression ? async (_c, next) => next() : compress()),
      )
      .use("/api/v1/meetings/partytracks/*", partytracksErrors)
      .use("/api/*", requireCompatibleClient)
      .use(
        "/api/*",
        except(
          ["/api/v1/files/pictures/:purpose", "/api/v1/mcp/call"],
          bodyLimit({
            maxSize: 1024 * 1024,
            onError: (c) =>
              respond(c, publicFailure("PAYLOAD_TOO_LARGE", "Request body is too large.")),
          }),
        ),
      )
      .use("/api/*", async (c, next) => {
        c.header("Cache-Control", "no-store");
        await next();
      })
      .use("/api/v1/*", trustedOrigin(trustedOrigins))
      .use("/api/auth/sign-out", async (c, next) => {
        await next();
        // Image previews stay in the browser cache for a day (D13); the next person on this browser
        // must not see them. The desktop app clears its own cache: its sign-out runs in Node.
        c.header("Clear-Site-Data", '"cache"');
      })
      .on(["GET", "POST"], "/api/auth/*", async (c) => {
        const response = await auth.handler(authRequest(c.req.raw, c.get("rateLimitIp")));
        const retry = response.headers.get("X-Retry-After");
        if (retry) c.header("Retry-After", retry);
        return response;
      })
      .route("/desktop", createDesktopRoutes(services.desktop))
      // Outside /api/v1: Stripe sends no browser origin and no session; its signature authenticates.
      .route("/api/webhooks/stripe", createStripeWebhookRoutes(services.billing))
      .route("/api/v1", products)
      .route("/api/v1/operator", createOperatorRoutes(services.operator, scopes))
      .notFound((c) => respond(c, publicFailure("NOT_FOUND", "Endpoint not found.")))
      .onError((error, c) => {
        if (
          error instanceof ServiceError &&
          (error.code === "RATE_LIMITED" || error.code === "SERVICE_UNAVAILABLE")
        )
          return rateFailure(c, error);
        if (error instanceof HTTPException && error.status === 400) {
          return respond(c, publicFailure("INVALID_INPUT", "Invalid request body."));
        }
        console.error("Request failed", error.name);
        return respond(
          c,
          failure("INTERNAL_ERROR", "The operation is unavailable. Please try again."),
        );
      })
  );
}

type AppSchema = ExtractSchema<ReturnType<typeof createApp>>;
// Flatten the accumulated route schema before the RPC client expands it.
export type AppType = Hono<{}, { [Path in keyof AppSchema]: AppSchema[Path] }>;
