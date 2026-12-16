import type { CreateManagedConnection } from "./index";
import { z } from "zod";

export const EXCEL_GRAPH_ENDPOINT = "https://graph.microsoft.com/v1.0";
export const EXCEL_READ_RANGE_TOOL = "excel_read_range";
export const EXCEL_MAX_CELLS = 1000;
export const EXCEL_CONSENT_NOTICE =
  "Excel via Microsoft Graph requires delegated Files.ReadWrite consent. This adapter only reads bounded ranges. Use a work or school account in the configured tenant.";

const uuid = z.uuid();
const segment = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_!{}-]+$/);
const address = z
  .string()
  .max(24)
  .regex(/^[A-Z]{1,3}[1-9][0-9]{0,6}(?::[A-Z]{1,3}[1-9][0-9]{0,6})?$/);

export function excelRangeBounds(value: string) {
  const cell = (reference: string) => {
    const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(reference);
    if (!match) return undefined;
    const column = match[1]!.split("").reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
    const row = Number(match[2]);
    return column <= 16_384 && row <= 1_048_576 ? { column, row } : undefined;
  };
  const parts = value.split(":");
  if (parts.length > 2) return undefined;
  const start = cell(parts[0]!);
  const end = cell(parts[1] ?? parts[0]!);
  if (!start || !end) return undefined;
  if (end.column < start.column || end.row < start.row) return undefined;
  const rows = end.row - start.row + 1;
  const columns = end.column - start.column + 1;
  return rows * columns <= EXCEL_MAX_CELLS ? { rows, columns } : undefined;
}

export const excelReadRangeArguments = z
  .object({
    workbookId: segment,
    worksheetId: segment,
    address: address.refine((value) => Boolean(excelRangeBounds(value)), {
      message: `Use one A1 range with at most ${EXCEL_MAX_CELLS} cells within worksheet limits.`,
    }),
  })
  .strict();
export type ExcelReadRangeArguments = z.infer<typeof excelReadRangeArguments>;

const presetInput = z
  .object({
    tenantId: uuid,
    clientId: uuid,
    name: z.string().trim().min(1).max(100),
    tier: z.enum(["workspace", "personal"]),
  })
  .strict();

export function createExcelOAuthPreset(
  input: z.infer<typeof presetInput>,
): CreateManagedConnection {
  const parsed = presetInput.parse(input);
  const authority = `https://login.microsoftonline.com/${parsed.tenantId.toLowerCase()}/oauth2/v2.0`;
  return {
    name: parsed.name,
    tier: parsed.tier,
    endpoint: EXCEL_GRAPH_ENDPOINT,
    auth: "oauth",
    tools: [EXCEL_READ_RANGE_TOOL],
    oauth: {
      clientId: parsed.clientId,
      authorizationUrl: `${authority}/authorize`,
      tokenUrl: `${authority}/token`,
      scopes: ["https://graph.microsoft.com/Files.ReadWrite", "offline_access"],
    },
  };
}

/** Graph grants must never be used with a custom MCP destination or authority. */
export function excelOAuthTenant(connection: {
  endpoint: string;
  auth: string;
  tools: string[];
  oauth?: {
    clientId: string;
    authorizationUrl: string;
    tokenUrl: string;
    scopes: string[];
  };
}): string | undefined {
  const graphScopes = connection.oauth?.scopes.some(
    (scope) => /^https:\/\/graph\.microsoft\.com(?:\/|$)/i.test(scope) || /^Files\./i.test(scope),
  );
  const graphHost = new URL(connection.endpoint).hostname.toLowerCase() === "graph.microsoft.com";
  const microsoftAuthority =
    connection.oauth &&
    [connection.oauth.authorizationUrl, connection.oauth.tokenUrl].some(
      (url) => new URL(url).hostname.toLowerCase() === "login.microsoftonline.com",
    );
  const microsoftProfile = graphHost || graphScopes || microsoftAuthority;
  if (!microsoftProfile && !connection.tools.includes(EXCEL_READ_RANGE_TOOL)) return undefined;
  const oauth = connection.oauth;
  const tenantId = oauth?.authorizationUrl.match(
    /^https:\/\/login\.microsoftonline\.com\/([0-9a-f-]+)\/oauth2\/v2\.0\/authorize$/,
  )?.[1];
  const validTarget =
    connection.endpoint === EXCEL_GRAPH_ENDPOINT &&
    connection.auth === "oauth" &&
    connection.tools.every((tool) => tool === EXCEL_READ_RANGE_TOOL);
  const validRegistration =
    oauth && uuid.safeParse(oauth.clientId).success && uuid.safeParse(tenantId).success;
  const validAuthority =
    validRegistration &&
    oauth.tokenUrl === `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
  const validScopes =
    oauth?.scopes.length === 2 &&
    oauth.scopes.includes("https://graph.microsoft.com/Files.ReadWrite") &&
    oauth.scopes.includes("offline_access");
  if (!validTarget || !validAuthority || !validScopes) {
    throw new Error(
      "Use the tenant-specific Excel OAuth preset with the fixed Graph endpoint and read tool.",
    );
  }
  return tenantId;
}
