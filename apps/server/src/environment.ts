import { desktopIdentity } from "@substrate/contracts/desktop/identity";
import { desktopOrigin } from "@substrate/contracts/desktop/links";

import { ipSources } from "./shared/rate-limit/identity";
import { BlockList, isIP } from "node:net";
import { z } from "zod";

function explicitOrigin(value: string) {
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol) || value.includes("*")) return undefined;
  const hasCredentials = url.username || url.password;
  const hasPathQueryOrFragment = url.pathname !== "/" || url.search || url.hash;
  return !hasCredentials && !hasPathQueryOrFragment && value === url.origin
    ? url.origin
    : undefined;
}
const originMessage = "Use explicit HTTP or HTTPS origins.";

const localAddresses = new BlockList();
localAddresses.addSubnet("127.0.0.0", 8, "ipv4");
localAddresses.addAddress("::1", "ipv6");
localAddresses.addAddress("0.0.0.0", "ipv4");
localAddresses.addAddress("::", "ipv6");

function productionOrigin(value: string) {
  const url = new URL(value);
  const hostname = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const family = isIP(hostname);
  return (
    url.protocol === "https:" &&
    hostname !== "localhost" &&
    !hostname.endsWith(".localhost") &&
    !(family && localAddresses.check(hostname, family === 6 ? "ipv6" : "ipv4"))
  );
}

const required = () => z.string({ error: "Required." });
const origin = required().transform((value, ctx) => {
  const valid = explicitOrigin(value);
  if (valid) return valid;
  ctx.addIssue({ code: "custom", message: originMessage });
  return z.NEVER;
});
const port = z.coerce.number().int().min(1, "Use a port from 1 to 65535.").max(65535);
const httpsURL = required().refine((value) => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && !url.username && !url.password;
}, "Use an HTTPS URL without credentials.");

const nonblank = required().refine((value) => value.trim().length > 0, "Required.");
const binaryFlag = z.enum(["0", "1"]);
const variables = z
  .object({
    NODE_ENV: z.string().optional(),
    SUBSTRATE_API_URL: origin.default("http://localhost:3001"),
    SERVER_PORT: port,
    SUBSTRATE_WEB_URL: origin.default("http://localhost:3000"),
    FRONTEND_ORIGINS: z
      .string()
      .optional()
      .transform((value, ctx) => {
        const entries = value?.split(",").map((entry) => explicitOrigin(entry.trim())) ?? [];
        const valid = entries.filter((entry) => entry !== undefined);
        if (valid.length === entries.length) return valid;
        ctx.addIssue({ code: "custom", message: originMessage });
        return z.NEVER;
      }),
    BETTER_AUTH_SECRET: required().min(32, "Use at least 32 characters."),
    DATABASE_URL: required(),
    MEETING_ANALYTICS_ROLE: z
      .string()
      .regex(/^[A-Za-z_][A-Za-z0-9_-]{0,62}$/, "Use the analytics login name only.")
      .optional(),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),
    SUBSTRATE_MEASURE_WORK: binaryFlag.default("0").transform((value) => value === "1"),
    SUBSTRATE_FETCH_LINK_TITLES: binaryFlag.default("1").transform((value) => value === "1"),
    SMTP_HOST: required(),
    SMTP_PORT: port.default(587),
    SMTP_SECURE: z
      .enum(["true", "false"], { error: "Use true or false." })
      .default("false")
      .transform((value) => value === "true"),
    SMTP_USER: nonblank,
    SMTP_PASSWORD: nonblank,
    EMAIL_FROM: required(),
    S3_ENDPOINT: z.url(),
    S3_REGION: nonblank,
    S3_BUCKET: nonblank,
    S3_ACCESS_KEY_ID: nonblank,
    S3_SECRET_ACCESS_KEY: nonblank,
    VALKEY_URL: nonblank,
    AI_GATEWAY_API_KEY: nonblank,
    AGENT_DECISION_MODEL: nonblank,
    SUBSTRATE_CLIENT_IP_SOURCE: z.enum(ipSources).default("direct"),
    REALTIME_CHANNEL: z.string().default("substrate:realtime:v1"),
    POSTHOG_API_KEY: z.string().trim().min(1),
    SUBSTRATE_WINDOWS_DOWNLOAD_URL: httpsURL,
    SUBSTRATE_MAC_DOWNLOAD_URL: httpsURL,
    SUBSTRATE_MAC_X64_DOWNLOAD_URL: httpsURL.optional(),
    GOOGLE_CLIENT_ID: nonblank,
    CLOUDFLARE_SFU_APP_ID: nonblank,
    CLOUDFLARE_SFU_APP_SECRET: nonblank,
    CLOUDFLARE_SFU_API_URL: z
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          ["http:", "https:"].includes(url.protocol) &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          !value.endsWith("/")
        );
      }, "Use an HTTP(S) SFU API base URL without credentials, query, fragment or trailing slash.")
      .default("https://rtc.live.cloudflare.com/v1"),
    SKILLS_CATALOG_URL: origin.default("https://skills.sh"),
    CLOUDFLARE_TURN_KEY_ID: nonblank,
    CLOUDFLARE_TURN_KEY_API_TOKEN: nonblank,
    GOOGLE_CLIENT_SECRET: nonblank,
    MICROSOFT_CLIENT_ID: z.string().optional(),
    MICROSOFT_CLIENT_SECRET: z.string().optional(),
    MICROSOFT_TENANT_ID: z
      .string()
      .regex(/^[A-Za-z0-9.-]{1,64}$/, "Use a tenant ID, a domain, or common.")
      .default("common"),
    VAPID_PUBLIC_KEY: nonblank,
    VAPID_PRIVATE_KEY: nonblank,
    VAPID_SUBJECT: required().refine(
      (value) => value.startsWith("mailto:") || URL.parse(value)?.protocol === "https:",
      "Use a mailto: address or an HTTPS URL.",
    ),
    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^(sk|rk)_(test|live)_\w+$/, "Use a Stripe secret or restricted API key.")
      .optional(),
    STRIPE_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_\w+$/, "Use the webhook endpoint's signing secret (whsec_…).")
      .optional(),
    STRIPE_SEAT_PRICE_ID: z
      .string()
      .regex(/^price_\w+$/, "Use the seat price's ID (price_…).")
      .optional(),
    STRIPE_PORTAL_CONFIGURATION_ID: z
      .string()
      .regex(/^bpc_\w+$/, "Use Substrate's dedicated portal configuration ID (bpc_…).")
      .optional(),
    // Kill switch: "1" mails owners of locked workspaces and deletes those whose lock ran out.
    // Off by default; set it to "0" to stop every deletion and its mails at once.
    SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS: binaryFlag
      .default("0")
      .transform((value) => value === "1"),
  })
  .superRefine((env, ctx) => {
    const stripe = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_SEAT_PRICE_ID"] as const;
    const stripeRequired = env.NODE_ENV === "production";
    if (stripeRequired && !env.STRIPE_PORTAL_CONFIGURATION_ID)
      ctx.addIssue({
        code: "custom",
        path: ["STRIPE_PORTAL_CONFIGURATION_ID"],
        message:
          "Required in production. Use Substrate's dedicated portal, not the account default.",
      });
    if (stripeRequired || stripe.some((key) => env[key]))
      for (const key of stripe.filter((key) => !env[key]))
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: stripeRequired
            ? `Required in production. Stripe billing needs all of ${stripe.join(", ")}; without them no workspace can pay and locked workspaces stay locked.`
            : `Set ${stripe.join(", ")} together.`,
        });
    for (const [user, password] of [["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"]] as const)
      if (Boolean(env[user]) !== Boolean(env[password]))
        ctx.addIssue({
          code: "custom",
          path: [env[user] ? password : user],
          message: `Set ${user} and ${password} together.`,
        });
    if (env.NODE_ENV === "production") {
      if (env.CLOUDFLARE_SFU_API_URL !== "https://rtc.live.cloudflare.com/v1")
        ctx.addIssue({
          code: "custom",
          path: ["CLOUDFLARE_SFU_API_URL"],
          message: "SFU API overrides are only allowed in development and tests.",
        });
      if (env.SKILLS_CATALOG_URL !== "https://skills.sh")
        ctx.addIssue({
          code: "custom",
          path: ["SKILLS_CATALOG_URL"],
          message: "Skill catalog overrides are only allowed in development and tests.",
        });
      if (!env.SUBSTRATE_FETCH_LINK_TITLES)
        ctx.addIssue({
          code: "custom",
          path: ["SUBSTRATE_FETCH_LINK_TITLES"],
          message: "Link titles can only be turned off in development and tests.",
        });
      for (const key of ["SUBSTRATE_API_URL", "SUBSTRATE_WEB_URL"] as const)
        if (!productionOrigin(env[key]))
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "Set an explicit HTTPS origin without localhost or loopback in production.",
          });
      if (env.FRONTEND_ORIGINS.some((value) => !productionOrigin(value)))
        ctx.addIssue({
          code: "custom",
          path: ["FRONTEND_ORIGINS"],
          message: "Use HTTPS origins without localhost or loopback in production.",
        });
    }
  })
  .transform((env) => {
    const { scheme: desktopScheme } = desktopIdentity(env.NODE_ENV === "production");
    return {
      production: env.NODE_ENV === "production",
      desktopScheme,
      apiURL: env.SUBSTRATE_API_URL,
      port: env.SERVER_PORT,
      webURL: env.SUBSTRATE_WEB_URL,
      trustedOrigins: [
        "substrate-mobile://",
        `${desktopScheme}:/`,
        ...new Set([
          env.SUBSTRATE_WEB_URL,
          env.SUBSTRATE_API_URL,
          desktopOrigin,
          ...(env.NODE_ENV === "production"
            ? []
            : ["http://localhost:3002", "http://127.0.0.1:3002"]),
          ...env.FRONTEND_ORIGINS,
        ]),
      ],
      authSecret: env.BETTER_AUTH_SECRET,
      databaseURL: env.DATABASE_URL,
      meetingAnalyticsRole: env.MEETING_ANALYTICS_ROLE,
      decisionGateway: { apiKey: env.AI_GATEWAY_API_KEY, model: env.AGENT_DECISION_MODEL },
      databasePoolSize: env.DATABASE_POOL_SIZE,
      measureWork: env.SUBSTRATE_MEASURE_WORK,
      fetchLinkTitles: env.SUBSTRATE_FETCH_LINK_TITLES,
      smtp: {
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
      },
      emailFrom: env.EMAIL_FROM,
      storage: {
        endpoint: env.S3_ENDPOINT,
        region: env.S3_REGION,
        bucket: env.S3_BUCKET,
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      valkeyURL: env.VALKEY_URL,
      clientIpSource: env.SUBSTRATE_CLIENT_IP_SOURCE,
      realtimeChannel: env.REALTIME_CHANNEL,
      posthogApiKey: env.POSTHOG_API_KEY,
      meetingSfu: {
        appId: env.CLOUDFLARE_SFU_APP_ID,
        appSecret: env.CLOUDFLARE_SFU_APP_SECRET,
        apiURL: env.CLOUDFLARE_SFU_API_URL,
      },
      meetingTurn: {
        keyId: env.CLOUDFLARE_TURN_KEY_ID,
        apiToken: env.CLOUDFLARE_TURN_KEY_API_TOKEN,
      },
      skillCatalogURL: env.SKILLS_CATALOG_URL,
      windowsDownloadURL: env.SUBSTRATE_WINDOWS_DOWNLOAD_URL,
      macDownloadURL: env.SUBSTRATE_MAC_DOWNLOAD_URL,
      macX64DownloadURL: env.SUBSTRATE_MAC_X64_DOWNLOAD_URL,
      push: {
        publicKey: env.VAPID_PUBLIC_KEY,
        privateKey: env.VAPID_PRIVATE_KEY,
        subject: env.VAPID_SUBJECT,
      },
      stripe:
        env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET && env.STRIPE_SEAT_PRICE_ID
          ? {
              secretKey: env.STRIPE_SECRET_KEY,
              webhookSecret: env.STRIPE_WEBHOOK_SECRET,
              seatPriceId: env.STRIPE_SEAT_PRICE_ID,
              ...(env.STRIPE_PORTAL_CONFIGURATION_ID && {
                portalConfigurationId: env.STRIPE_PORTAL_CONFIGURATION_ID,
              }),
            }
          : undefined,
      deleteLockedOrganizations: env.SUBSTRATE_DELETE_LOCKED_ORGANIZATIONS,
      calendarProviders: {
        google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
        microsoft:
          env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET
            ? {
                clientId: env.MICROSOFT_CLIENT_ID,
                clientSecret: env.MICROSOFT_CLIENT_SECRET,
                tenantId: env.MICROSOFT_TENANT_ID,
              }
            : undefined,
      },
    };
  });

export type ServerEnvironment = z.output<typeof variables>;

export function parseServerEnvironment(env: Record<string, string | undefined>) {
  if (env.NODE_ENV === "production") {
    for (const key of ["DATABASE_URL", "MIGRATION_DATABASE_URL", "MEETING_ANALYTICS_DATABASE_URL"])
      if (env[key]) throw new Error(`Remove ${key} from the production API.`);
    const url = URL.parse(env.RUNTIME_DATABASE_URL ?? "");
    if (!url?.username || !url.hostname || !["postgres:", "postgresql:"].includes(url.protocol))
      throw new Error("RUNTIME_DATABASE_URL: Set a PostgreSQL URL with the API role.");
    env = { ...env, DATABASE_URL: env.RUNTIME_DATABASE_URL };
  }
  const result = variables.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== "")),
  );
  if (!result.success)
    throw new Error(
      `Invalid server environment:\n${result.error.issues
        .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
        .join("\n")}`,
    );
  return result.data;
}

export const environment = parseServerEnvironment(process.env);
