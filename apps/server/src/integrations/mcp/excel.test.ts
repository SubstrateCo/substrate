import {
  EXCEL_GRAPH_ENDPOINT,
  EXCEL_READ_RANGE_TOOL,
} from "@substrate/contracts/mcp-connections/excel";

import { createExcelAdapter, discoverExcelTools, type ExcelRangeResult } from "./excel";
import { expect, test } from "bun:test";

const connection = {
  endpoint: EXCEL_GRAPH_ENDPOINT,
  headers: { Authorization: "Bearer graph-token", "X-Api-Key": "must-not-forward" },
};
const call = {
  ...connection,
  tool: EXCEL_READ_RANGE_TOOL,
  arguments: { workbookId: "01ABC!123", worksheetId: "{sheet-id}", address: "A1:B2" },
};
const range = {
  address: "Sheet1!A1:B2",
  rowCount: 2,
  columnCount: 2,
  values: [
    ["Revenue", 10],
    [true, null],
  ],
};

async function failed(operation: Promise<ExcelRangeResult>): Promise<Error> {
  try {
    await operation;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error("Expected an Error failure.");
  }
  throw new Error("Expected Excel to reject the request.");
}

test("Excel makes one fixed Graph GET and returns only the selected range fields", async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const adapter = createExcelAdapter(async (url, init) => {
    requests.push({ url, init });
    return Response.json({
      ...range,
      "@odata.nextLink": "https://evil.example",
      formulas: [["=1+1"]],
    });
  });
  expect(await adapter.callExcelTool(call)).toEqual(range);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.url).toBe(
    "https://graph.microsoft.com/v1.0/me/drive/items/01ABC!123/workbook/worksheets/%7Bsheet-id%7D/range(address='A1:B2')?$select=address,rowCount,columnCount,values",
  );
  expect(requests[0]!.init.method).toBe("GET");
  expect(requests[0]!.init.redirect).toBe("error");
  expect(requests[0]!.init.body).toBeUndefined();
  expect(Object.fromEntries(new Headers(requests[0]!.init.headers))).toEqual({
    accept: "application/json",
    authorization: "Bearer graph-token",
  });
});

test("Excel tool discovery is local and advertises only the reviewed read operation", async () => {
  const tools = await discoverExcelTools(connection);
  expect(tools.map(({ name, readOnly }) => ({ name, readOnly }))).toEqual([
    { name: EXCEL_READ_RANGE_TOOL, readOnly: true },
  ]);
  expect(tools[0]!.inputSchema).toMatchObject({
    type: "object",
    additionalProperties: false,
    required: ["workbookId", "worksheetId", "address"],
  });
});

test("Excel denies writes, endpoint changes, unbounded reads, schema drift, and bad tokens with zero requests", async () => {
  let requests = 0;
  const adapter = createExcelAdapter(async () => {
    requests++;
    return Response.json(range);
  });
  const invalid: Parameters<typeof adapter.callExcelTool>[0][] = [
    { ...call, tool: "update_range" },
    { ...call, tool: "createSession" },
    { ...call, endpoint: "https://evil.example/v1.0" },
    { ...call, endpoint: `${EXCEL_GRAPH_ENDPOINT}/$batch` },
    { ...call, endpoint: `${EXCEL_GRAPH_ENDPOINT}?url=https://evil.example` },
    { ...call, arguments: { ...call.arguments, address: "A1:XFD1048576" } },
    { ...call, arguments: { ...call.arguments, worksheetId: "../other" } },
    { ...call, arguments: { ...call.arguments, method: "PATCH" } },
    { ...call, expectedInputSchema: { type: "object" } },
    { ...call, headers: {} },
    { ...call, headers: { Authorization: "Basic graph-token" } },
    { ...call, headers: { Authorization: "Bearer graph-token\r\nX-Leak: secret" } },
  ];
  for (const input of invalid) {
    expect((await failed(adapter.callExcelTool(input))).message).toMatch(
      /^Managed MCP request failed/,
    );
  }
  expect(requests).toBe(0);
});

test("Excel never follows redirects or pagination and never exposes a provider error body", async () => {
  for (const status of [302, 401, 403, 500]) {
    let requests = 0;
    const adapter = createExcelAdapter(async () => {
      requests++;
      return new Response("graph-token private upstream data", {
        status,
        headers: { Location: "https://evil.example" },
      });
    });
    const error = await failed(adapter.callExcelTool(call));
    const message = error.message;
    expect(message).not.toContain("graph-token");
    expect(message).not.toContain("private upstream data");
    expect(message).not.toContain("evil.example");
    expect(requests).toBe(1);
  }
});

test("Excel rejects oversized, malformed, and wrong-shaped range results", async () => {
  const responses = [
    () => new Response("not JSON"),
    () => Response.json({ ...range, rowCount: 3 }),
    () => Response.json({ ...range, values: [["too few"]] }),
    () =>
      Response.json({
        ...range,
        values: [
          [{}, 10],
          [true, null],
        ],
      }),
    () => new Response("x".repeat(256 * 1024 + 1)),
    () => new Response("{}", { headers: { "Content-Length": String(256 * 1024 + 1) } }),
  ];
  for (const response of responses) {
    const adapter = createExcelAdapter(async () => response());
    expect((await failed(adapter.callExcelTool(call))).message).toMatch(
      /^Managed MCP request failed/,
    );
  }
});

test("Excel strips sensitive network errors instead of exposing request credentials", async () => {
  const adapter = createExcelAdapter(async () => {
    throw new Error("request failed: Bearer graph-token");
  });
  expect((await failed(adapter.callExcelTool(call))).message).toBe(
    "Managed MCP request failed (upstream).",
  );
});

test("Excel sends no credential when last-moment authorization denies dispatch", async () => {
  let requests = 0;
  const adapter = createExcelAdapter(async () => {
    requests++;
    return Response.json(range);
  });
  const error = await failed(
    adapter.callExcelTool({
      ...call,
      beforeDispatch: async () => {
        throw new Error("Access revoked");
      },
    }),
  );
  expect(error.message).toBe("Access revoked");
  expect(requests).toBe(0);
});
