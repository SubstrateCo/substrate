import {
  EXCEL_GRAPH_ENDPOINT,
  EXCEL_READ_RANGE_TOOL,
  excelRangeBounds,
  excelReadRangeArguments,
} from "@substrate/contracts/mcp-connections/excel";

import { ManagedMcpTransportError, safeFetch } from "./egress";
import type { RemoteTool } from "./tool-policy";
import type { callTool, discoverTools } from "./transport";
import { z } from "zod";

const MAX_RESULT_BYTES = 256 * 1024;
export type ExcelRangeResult = {
  address: string;
  rowCount: number;
  columnCount: number;
  values: (string | number | boolean | null)[][];
};

function validateConnection(connection: Parameters<typeof discoverTools>[0]) {
  if (connection.endpoint !== EXCEL_GRAPH_ENDPOINT) {
    throw new ManagedMcpTransportError("excel_endpoint");
  }
}

export function discoverExcelTools(
  connection: Parameters<typeof discoverTools>[0],
): Promise<RemoteTool[]> {
  validateConnection(connection);
  // SAFETY: This fixed object schema emits only string/object keywords supported by the SDK schema type.
  const inputSchema = z.toJSONSchema(excelReadRangeArguments) as RemoteTool["inputSchema"];
  return Promise.resolve([
    {
      name: EXCEL_READ_RANGE_TOOL,
      description:
        "Read one explicit Excel range (at most 1000 cells) by workbook and worksheet ID. No sessions, writes, formulas, or arbitrary URLs.",
      inputSchema,
      readOnly: true,
    },
  ]);
}

export function createExcelAdapter(request: typeof safeFetch = safeFetch) {
  async function callExcelTool(input: Parameters<typeof callTool>[0]): Promise<ExcelRangeResult> {
    validateConnection(input);
    if (input.tool !== EXCEL_READ_RANGE_TOOL) throw new ManagedMcpTransportError("read_only");
    const parsed = excelReadRangeArguments.safeParse(input.arguments);
    if (!parsed.success) throw new ManagedMcpTransportError("excel_arguments");
    if (
      input.expectedInputSchema &&
      JSON.stringify(input.expectedInputSchema) !==
        JSON.stringify(z.toJSONSchema(excelReadRangeArguments))
    ) {
      throw new ManagedMcpTransportError("schema_changed");
    }
    let authorization: string | null;
    try {
      authorization = new Headers(input.headers).get("authorization");
    } catch {
      throw new ManagedMcpTransportError("excel_credential");
    }
    if (
      !authorization ||
      !/^Bearer [A-Za-z0-9._~+/-]+=*$/.test(authorization) ||
      authorization.length > 8192
    ) {
      throw new ManagedMcpTransportError("excel_credential");
    }
    const { workbookId, worksheetId, address } = parsed.data;
    const bounds = excelRangeBounds(address)!;
    // All variable path components have a restricted alphabet; no caller can choose a host or operation.
    const url = `${EXCEL_GRAPH_ENDPOINT}/me/drive/items/${encodeURIComponent(workbookId)}/workbook/worksheets/${encodeURIComponent(worksheetId)}/range(address='${address}')?$select=address,rowCount,columnCount,values`;
    await input.beforeDispatch?.();
    try {
      const response = await request(url, {
        method: "GET",
        headers: { Authorization: authorization, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 401) throw new ManagedMcpTransportError("reconnect_required");
        if (response.status === 403) throw new ManagedMcpTransportError("insufficient_scope");
        throw new ManagedMcpTransportError("upstream");
      }
      if (
        !response.body ||
        Number(response.headers.get("content-length") ?? 0) > MAX_RESULT_BYTES
      ) {
        await response.body?.cancel();
        throw new ManagedMcpTransportError("response_size");
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        let chunk = await reader.read();
        while (!chunk.done) {
          bytes += chunk.value.byteLength;
          if (bytes > MAX_RESULT_BYTES) throw new ManagedMcpTransportError("response_size");
          chunks.push(chunk.value);
          chunk = await reader.read();
        }
      } finally {
        await reader.cancel();
      }
      const cell = z.union([z.string().max(32_768), z.number(), z.boolean(), z.null()]);
      const result = z
        .object({
          address: z.string().min(1).max(500),
          rowCount: z.literal(bounds.rows),
          columnCount: z.literal(bounds.columns),
          values: z.array(z.array(cell).length(bounds.columns)).length(bounds.rows),
        })
        .safeParse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (!result.success) throw new ManagedMcpTransportError("excel_response");
      // Do not expose @odata links, provider errors, formulas, or other response metadata.
      return result.data;
    } catch (error) {
      if (error instanceof ManagedMcpTransportError) throw error;
      throw new ManagedMcpTransportError("upstream");
    }
  }
  return { discoverExcelTools, callExcelTool };
}

export const { callExcelTool } = createExcelAdapter();
