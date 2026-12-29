import { excelOAuthTenant } from "./excel";
import {
  selectedGoogleWorkspaceServices,
  type GoogleAccount,
  type GoogleSelection,
} from "./google";
import { z } from "zod";

const id = z.string().min(1).max(200);
const toolName = z.string().min(1).max(200);
export const maxManagedTools = 100;
const uniqueTools = z
  .array(toolName)
  .max(maxManagedTools)
  .refine((tools) => new Set(tools).size === tools.length, "Choose each tool only once.");
const managedSecret = z
  .string()
  .min(1)
  .max(16_384)
  .regex(/^[^\r\n]+$/, "Credentials cannot contain line breaks.");
const httpsUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  }, "Use an HTTPS URL without credentials or a fragment.");

export const managedOAuth = z
  .object({
    clientId: z.string().min(1).max(500),
    authorizationUrl: httpsUrl,
    tokenUrl: httpsUrl,
    scopes: z.array(z.string().min(1).max(300)).max(100),
  })
  .strict();

export const createManagedConnection = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine(
        (value) =>
          !["substrate", "substrate-managed", "managed"].includes(
            value.toLowerCase().replace(/[\s_]+/g, "-"),
          ),
        "This connection name is reserved.",
      ),
    tier: z.enum(["workspace", "personal"]),
    endpoint: httpsUrl,
    auth: z.enum(["none", "bearer", "header", "oauth"]),
    headerName: z
      .string()
      .regex(/^[A-Za-z0-9-]+$/)
      .max(100)
      .optional(),
    tools: uniqueTools,
    secret: managedSecret.optional(),
    oauth: managedOAuth.optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (URL.canParse(input.endpoint) && new URL(input.endpoint).search) {
      context.addIssue({
        code: "custom",
        path: ["endpoint"],
        message: "Use a credential-free endpoint without query parameters.",
      });
    }
    if (
      input.auth === "header" &&
      (!input.headerName ||
        /^(authorization|cookie|host|connection|content-length|transfer-encoding|proxy-.*|sec-.*|x-forwarded-.*)$/i.test(
          input.headerName,
        ))
    ) {
      context.addIssue({
        code: "custom",
        path: ["headerName"],
        message: "Choose a permitted credential header.",
      });
    }
    if ((input.auth === "header" || input.auth === "bearer") && !input.secret) {
      context.addIssue({ code: "custom", path: ["secret"], message: "A credential is required." });
    }
    if ((input.auth === "oauth") !== Boolean(input.oauth)) {
      context.addIssue({
        code: "custom",
        path: ["oauth"],
        message: "OAuth registration must match the authentication mode.",
      });
    }
    if (input.auth === "none" && input.secret) {
      context.addIssue({
        code: "custom",
        path: ["secret"],
        message: "Anonymous connections cannot store credentials.",
      });
    }
    if (input.auth !== "header" && input.headerName) {
      context.addIssue({
        code: "custom",
        path: ["headerName"],
        message: "Only header authentication can set a credential header.",
      });
    }
    let excel: ReturnType<typeof excelOAuthTenant>;
    let google: ReturnType<typeof selectedGoogleWorkspaceServices>;
    try {
      excel = excelOAuthTenant(input);
      google = selectedGoogleWorkspaceServices(input);
    } catch {
      context.addIssue({
        code: "custom",
        path: ["oauth"],
        message: "Use the Excel or Google Workspace OAuth preset.",
      });
      return;
    }
    if (input.auth === "oauth" && !excel && !google) {
      context.addIssue({
        code: "custom",
        path: ["oauth"],
        message: "Use the Excel or Google Workspace OAuth preset.",
      });
      return;
    }
    if (google && !input.secret) {
      context.addIssue({
        code: "custom",
        path: ["secret"],
        message: "A Google client secret is required.",
      });
    }
  });

export type CreateManagedConnection = z.infer<typeof createManagedConnection>;
export type ManagedConnection = Omit<CreateManagedConnection, "secret"> & {
  googleAccount?: Omit<GoogleAccount, "tools" | "sub">;
  googleLimit?: GoogleSelection;
  googleRevision?: number;
  id: string;
  agentIds: string[];
  connected: boolean;
  canManage: boolean;
};

export const managedConnectionParams = z.object({ connectionId: id });
export const updateManagedConnectionTools = z
  .object({
    revision: z.number().int().positive(),
    tools: uniqueTools,
    confirmExpansion: z.boolean(),
  })
  .strict();
export type UpdateManagedConnectionTools = z.infer<typeof updateManagedConnectionTools>;
export const assignManagedConnection = z.object({ agentId: id, enabled: z.boolean() }).strict();
export const rotateManagedConnection = z.object({ secret: managedSecret }).strict();
export const managedGatewayRequest = z
  .object({
    organizationId: id,
    turnId: id,
    attempt: z.number().int().positive(),
    agentId: id,
    installationId: id,
    connectionId: id.optional(),
    tool: toolName.optional(),
    arguments: z.record(z.string(), z.unknown()).optional(),
    requestId: id,
  })
  .strict();
export type ManagedGatewayRequest = z.infer<typeof managedGatewayRequest>;
