import type { NativeRequestPayload } from "@substrate/contracts/harness-runtime";

import { permissionRequest } from "./permission-request.ts";
import {
  acpRequestData,
  acpRequestResponse,
  asksForSecret,
  normalizeAcpRequest,
} from "./requests.ts";
import type {
  ElicitationContentValue,
  ElicitationPropertySchema,
} from "@agentclientprotocol/sdk/unstable";
import { expect, test } from "bun:test";

const denyOption = (payload: NativeRequestPayload) =>
  payload.type === "approval"
    ? payload.options.find((option) => option.style === "deny")?.id
    : undefined;

const permission = (options: { optionId: string; name: string; kind: string }[]) =>
  acpRequestData.parse({
    sessionId: "s1",
    toolCall: { toolCallId: "t1", title: "Run ls", rawInput: { command: "ls -la" } },
    options,
  });

const fullOptions = [
  { optionId: "always", name: "Always allow", kind: "allow_always" },
  { optionId: "once", name: "Allow", kind: "allow_once" },
  { optionId: "never", name: "Always reject", kind: "reject_always" },
  { optionId: "no", name: "Reject", kind: "reject_once" },
];

test("permission options keep their ACP IDs, and one-time choices are the primary buttons", () => {
  const data = permission(fullOptions);
  expect(normalizeAcpRequest("permission", data)).toEqual({
    type: "approval",
    title: "Run ls",
    detail: "ls -la",
    options: [
      { id: "always", label: "Always allow", style: "neutral" },
      { id: "once", label: "Allow", style: "approve" },
      { id: "never", label: "Always reject", style: "neutral" },
      { id: "no", label: "Reject", style: "deny" },
    ],
  });
  expect(acpRequestResponse("permission", data, { type: "approval", optionId: "always" })).toBe(
    "always",
  );
});

test("an expired permission picks reject_once, and cancels when no option rejects", () => {
  const data = permission(fullOptions);
  const payload = normalizeAcpRequest("permission", data)!;
  const expired = { type: "approval" as const, optionId: denyOption(payload)! };
  expect(acpRequestResponse("permission", data, expired)).toBe("no");

  const allowOnly = permission([{ optionId: "ok", name: "Allow", kind: "allow_once" }]);
  expect(denyOption(normalizeAcpRequest("permission", allowOnly)!)).toBeUndefined();
  expect(
    acpRequestResponse("permission", allowOnly, { type: "questions", answers: {} }),
  ).toBeNull();
});

test("without allow_once or reject_once, the first allow and reject options are primary", () => {
  const payload = normalizeAcpRequest(
    "permission",
    permission([
      { optionId: "a", name: "Always allow", kind: "allow_always" },
      { optionId: "r", name: "Always reject", kind: "reject_always" },
    ]),
  );
  expect(payload?.type === "approval" && payload.options.map((option) => option.style)).toEqual([
    "approve",
    "deny",
  ]);
});

test("a permission without usable options cannot be shown", () => {
  expect(normalizeAcpRequest("permission", permission([]))).toBeNull();
  expect(
    normalizeAcpRequest("permission", acpRequestData.parse({ toolCall: { title: "Edit" } })),
  ).toBeNull();
});

test("permission details fall back to file locations, then the raw input", () => {
  const located = acpRequestData.parse({
    toolCall: { title: "Edit", locations: [{ path: "src/a.ts" }, { path: "src/b.ts" }] },
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", located)).toMatchObject({
    detail: "src/a.ts\nsrc/b.ts",
  });
  const raw = acpRequestData.parse({
    toolCall: { rawInput: { url: "https://example.com" } },
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", raw)).toMatchObject({
    title: "Allow this action?",
    detail: JSON.stringify({ url: "https://example.com" }, null, 2),
  });
});

test("Antigravity MCP permission shows the server, tool and arguments and returns the selected native ID", () => {
  const request = {
    sessionId: "s1",
    toolCall: {
      toolCallId: "tool-1",
      title: "MCP Tool list_projects",
      rawInput: { Arguments: {}, ServerName: "workspace", ToolName: "list_projects" },
    },
    options: fullOptions,
  };
  const data = acpRequestData.parse(request);
  const payload = normalizeAcpRequest("permission", data, "antigravity");
  expect(payload).toMatchObject({
    type: "approval",
    title: "MCP Tool list_projects",
    detail: "Server: workspace\nTool: list_projects\nArguments: {}",
    options: expect.arrayContaining([
      { id: "once", label: "Allow", style: "approve" },
      { id: "no", label: "Reject", style: "deny" },
    ]),
  });
  const native = permissionRequest(request);
  for (const optionId of ["once", "no"]) {
    const response = acpRequestResponse(
      "permission",
      data,
      { type: "approval", optionId },
      "antigravity",
    );
    expect(native.parse(response)).toEqual({ outcome: { outcome: "selected", optionId } });
  }
});

test("Antigravity asks interaction permission requests as questions and cancels without one valid choice", () => {
  const id = "interaction_9960062f";
  const request = {
    sessionId: "s1",
    toolCall: { toolCallId: id, title: "Which result label should we use?", rawInput: {} },
    options: [
      { optionId: "1", name: "Verified", kind: "allow_once" },
      { optionId: "opaque:2", name: "Verified", kind: "allow_once" },
    ],
  };
  const data = acpRequestData.parse(request);
  expect(normalizeAcpRequest("permission", data, "claude")?.type).toBe("approval");
  expect(normalizeAcpRequest("permission", data, "antigravity")).toMatchObject({
    type: "questions",
    questions: [
      {
        id,
        question: "Which result label should we use?",
        multiSelect: false,
        allowCustom: false,
        options: [{ label: "Verified" }, { label: "Verified (2)" }],
      },
    ],
  });
  const native = permissionRequest(request);
  const answer = (answers: Record<string, string[]>) =>
    native.parse(
      acpRequestResponse("permission", data, { type: "questions", answers }, "antigravity"),
    );
  expect(answer({ [id]: ["Verified (2)"] })).toEqual({
    outcome: { outcome: "selected", optionId: "opaque:2" },
  });
  for (const answers of [[], ["invalid"], ["Verified", "Verified (2)"]]) {
    expect(answer({ [id]: answers })).toEqual({ outcome: { outcome: "cancelled" } });
  }
  expect(answer({})).toEqual({ outcome: { outcome: "cancelled" } });
  expect(
    acpRequestResponse("permission", data, { type: "approval", optionId: "1" }, "antigravity"),
  ).toBeNull();
});

test("Antigravity permission conventions do not change standard requests", () => {
  const data = acpRequestData.parse({
    toolCall: {
      toolCallId: "interaction_1",
      title: "MCP Tool inspect",
      rawInput: { ServerName: "workspace", ToolName: "inspect", Arguments: {} },
    },
    options: fullOptions,
  });
  const standard = normalizeAcpRequest("permission", data);
  expect(standard).toMatchObject({
    type: "approval",
    detail: JSON.stringify(data.toolCall?.rawInput, null, 2),
  });
  for (const harness of ["claude", "codex", "opencode"] as const) {
    expect(normalizeAcpRequest("permission", data, harness)).toEqual(standard);
    expect(
      acpRequestResponse("permission", data, { type: "approval", optionId: "once" }, harness),
    ).toBe("once");
  }
});

test("Antigravity MCP details retain shared fallbacks for malformed input", () => {
  const data = acpRequestData.parse({
    toolCall: {
      title: "MCP Tool inspect",
      rawInput: { ServerName: "", ToolName: "inspect", command: "inspect --help" },
    },
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", data, "antigravity")).toMatchObject({
    type: "approval",
    detail: "inspect --help",
  });
});

test("ACP v2 permissions use the prompt title and show the command or tool call subject", () => {
  const command = acpRequestData.parse({
    sessionId: "s1",
    title: "Run a command",
    description: "Lists files",
    subject: { type: "command", command: "ls -la", cwd: "/work" },
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", command)).toMatchObject({
    title: "Run a command",
    detail: "ls -la",
  });
  const toolCall = acpRequestData.parse({
    sessionId: "s1",
    title: "Edit files",
    subject: {
      type: "tool_call",
      toolCall: { toolCallId: "t1", locations: [{ path: "/work/a.ts" }] },
    },
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", toolCall)).toMatchObject({
    title: "Edit files",
    detail: "/work/a.ts",
  });
  const described = acpRequestData.parse({
    title: "Use the network",
    description: "Fetches the release notes",
    options: fullOptions,
  });
  expect(normalizeAcpRequest("permission", described)).toMatchObject({
    detail: "Fetches the release notes",
  });
});

test("long titles and details are clipped to the payload limits", () => {
  const payload = normalizeAcpRequest(
    "permission",
    acpRequestData.parse({
      toolCall: { title: "t".repeat(400), rawInput: { command: "x".repeat(9000) } },
      options: fullOptions,
    }),
  );
  expect(payload?.type === "approval" && payload.title.length).toBe(300);
  expect(payload?.type === "approval" && payload.detail?.length).toBe(8000);
  expect(payload?.type === "approval" && payload.title.endsWith("…")).toBe(true);
});

const form = acpRequestData.parse({
  sessionId: "s1",
  mode: "form",
  message: "Deploy settings",
  requestedSchema: {
    type: "object",
    properties: {
      env: {
        type: "string",
        title: "Environment",
        oneOf: [
          { const: "prod", title: "Production" },
          { const: "dev", title: "Development", description: "Daily builds" },
        ],
      },
      region: { type: "string", enum: ["eu", "us"] },
      note: { type: "string", description: "Anything else?" },
      notify: { type: "boolean" },
      count: { type: "integer" },
      targets: { type: "array", items: { anyOf: [{ const: "web", title: "Web" }] } },
      future: { type: "_custom" },
    },
    required: ["env", "count"],
  },
});

test("form fields become questions that the owner may skip unless required, and unknown optional fields are skipped", () => {
  const payload = normalizeAcpRequest("input", form);
  expect(payload).toEqual({
    type: "questions",
    title: "Deploy settings",
    questions: [
      {
        id: "env",
        header: "Environment",
        question: "Environment",
        options: [
          { label: "Production", description: null },
          { label: "Development", description: "Daily builds" },
        ],
        multiSelect: false,
        allowCustom: false,
      },
      {
        id: "region",
        header: "region",
        question: "region",
        options: [
          { label: "eu", description: null },
          { label: "us", description: null },
        ],
        multiSelect: false,
        allowCustom: false,
        optional: true,
      },
      {
        id: "note",
        header: "note",
        question: "Anything else?",
        options: [],
        multiSelect: false,
        allowCustom: true,
        optional: true,
      },
      {
        id: "notify",
        header: "notify",
        question: "notify",
        options: [
          { label: "Yes", description: null },
          { label: "No", description: null },
        ],
        multiSelect: false,
        allowCustom: false,
        optional: true,
      },
      {
        id: "count",
        header: "count",
        question: "count",
        options: [],
        multiSelect: false,
        allowCustom: true,
      },
      {
        id: "targets",
        header: "targets",
        question: "targets",
        options: [{ label: "Web", description: null }],
        multiSelect: true,
        allowCustom: false,
        optional: true,
      },
    ],
  });
});

test("form answers convert to typed elicitation content", () => {
  expect(
    acpRequestResponse("input", form, {
      type: "questions",
      answers: {
        env: ["Development"],
        region: ["us"],
        note: ["Ship it"],
        notify: ["No"],
        count: ["3"],
        targets: ["Web"],
        unknown: ["x"],
      },
    }),
  ).toEqual({
    action: "accept",
    content: {
      env: "dev",
      region: "us",
      note: "Ship it",
      notify: false,
      count: 3,
      targets: ["web"],
    },
  });
});

test("standard form choices round-trip distinct values with identical or clipped labels", () => {
  for (const titles of [
    ["Same", "Same", "Same (2)"],
    ["x".repeat(501) + "a", "x".repeat(501) + "b", "Other"],
  ]) {
    const data = acpRequestData.parse({
      mode: "form",
      requestedSchema: {
        properties: {
          pick: {
            type: "string",
            oneOf: titles.map((title, index) => ({ const: `value-${index}`, title })),
          },
        },
        required: ["pick"],
      },
    });
    const payload = normalizeAcpRequest("input", data);
    if (payload?.type !== "questions") throw new Error("Expected questions");
    const options = payload.questions[0]!.options;
    expect(new Set(options.map((option) => option.label)).size).toBe(3);
    options.forEach((option, index) => {
      expect(
        acpRequestResponse("input", data, {
          type: "questions",
          answers: { pick: [option.label] },
        }),
      ).toEqual({ action: "accept", content: { pick: `value-${index}` } });
    });
  }
});

test("a form declines when answers are empty or miss a required field", () => {
  expect(acpRequestResponse("input", form, { type: "questions", answers: {} })).toEqual({
    action: "decline",
  });
  expect(
    acpRequestResponse("input", form, {
      type: "questions",
      answers: { env: ["Production"], count: ["2.5"] },
    }),
  ).toEqual({ action: "decline" });
});

test("forms reject required keys absent from properties, including confirmation answers", () => {
  for (const properties of [{}, { present: { type: "string" } }]) {
    const data = acpRequestData.parse({
      mode: "form",
      requestedSchema: { properties, required: ["missing"] },
    });
    expect(normalizeAcpRequest("input", data)).toBeNull();
    expect(acpRequestResponse("input", data, { type: "approval", optionId: "accept" })).toEqual({
      action: "decline",
    });
    expect(
      acpRequestResponse("input", data, {
        type: "questions",
        answers: { present: ["answer"] },
      }),
    ).toEqual({ action: "decline" });
  }
});

test("closed choices cannot be empty or lose options at the display limit", () => {
  for (const values of [[], Array.from({ length: 21 }, (_, index) => `value-${index}`)]) {
    for (const property of [
      { type: "string", enum: values },
      { type: "string", oneOf: values.map((value) => ({ const: value })) },
      { type: "array", items: { type: "string", enum: values } },
      { type: "array", items: { anyOf: values.map((value) => ({ const: value })) } },
    ]) {
      const data = acpRequestData.parse({
        mode: "form",
        requestedSchema: { properties: { pick: property } },
      });
      expect(normalizeAcpRequest("input", data)).toBeNull();
      expect(
        acpRequestResponse("input", data, { type: "questions", answers: { pick: ["invented"] } }),
      ).toEqual({ action: "decline" });
    }
  }
  const data = acpRequestData.parse({
    mode: "form",
    requestedSchema: {
      properties: {
        pick: { type: "string", enum: Array.from({ length: 20 }, (_, index) => `value-${index}`) },
      },
    },
  });
  const payload = normalizeAcpRequest("input", data);
  if (payload?.type !== "questions") throw new Error("Expected questions");
  expect(payload.questions[0]!.options).toHaveLength(20);
  expect(
    acpRequestResponse("input", data, {
      type: "questions",
      answers: { pick: ["value-19"] },
    }),
  ).toEqual({ action: "accept", content: { pick: "value-19" } });
});

test("numeric answers reject nondecimal syntax, unsafe integers and lossy fractional values", () => {
  for (const type of ["number", "integer"]) {
    const data = acpRequestData.parse({
      mode: "form",
      requestedSchema: { properties: { count: { type } }, required: ["count"] },
    });
    const answer = (value: string) =>
      acpRequestResponse("input", data, { type: "questions", answers: { count: [value] } });
    for (const value of ["0x10", "0b10", "0o10", "Infinity", "NaN", "1e-999"])
      expect(answer(value)).toEqual({ action: "decline" });
    expect(answer(" -1.25e2 ")).toEqual({ action: "accept", content: { count: -125 } });
    if (type === "integer") {
      for (const value of ["9007199254740993", "1.0000000000000001", "1.5"])
        expect(answer(value)).toEqual({ action: "decline" });
      expect(answer("9007199254740991")).toEqual({
        action: "accept",
        content: { count: Number.MAX_SAFE_INTEGER },
      });
    }
  }
});

test("form answers respect numeric, Unicode string and list bounds even for optional fields", () => {
  for (const [property, invalid, valid, expected] of [
    [{ type: "number", minimum: 2, maximum: 4 }, ["1"], ["4"], 4],
    [{ type: "integer", minimum: 2, maximum: 4 }, ["5"], ["2"], 2],
    [{ type: "string", minLength: 2, maxLength: 3 }, ["a"], ["😀a"], "😀a"],
    [{ type: "string", maxLength: 2 }, ["abc"], ["😀a"], "😀a"],
    [{ type: "string", enum: ["abc"], maxLength: 2 }, ["abc"], [], undefined],
    [
      { type: "array", items: { type: "string", enum: ["a", "b", "c"] }, minItems: 2, maxItems: 2 },
      ["a"],
      ["a", "b"],
      ["a", "b"],
    ],
    [
      { type: "array", items: { type: "string", enum: ["a", "b", "c"] }, maxItems: 2 },
      ["a", "b", "c"],
      ["a", "b"],
      ["a", "b"],
    ],
  ] satisfies [
    property: ElicitationPropertySchema,
    invalid: string[],
    valid: string[],
    expected: ElicitationContentValue | undefined,
  ][]) {
    const data = acpRequestData.parse({
      mode: "form",
      requestedSchema: { properties: { value: property } },
    });
    expect(
      acpRequestResponse("input", data, {
        type: "questions",
        answers: { value: [...invalid] },
      }),
    ).toEqual({ action: "decline" });
    if (expected !== undefined)
      expect(
        acpRequestResponse("input", data, {
          type: "questions",
          answers: { value: [...valid] },
        }),
      ).toEqual({ action: "accept", content: { value: expected } });
  }
});

test("companion answers keep their own declared size bounds", () => {
  const data = acpRequestData.parse({
    mode: "form",
    requestedSchema: {
      properties: {
        pick: { type: "string", enum: ["a"] },
        pick_custom: { type: "string", maxLength: 3 },
      },
      required: ["pick"],
    },
  });
  expect(normalizeAcpRequest("input", data)).toMatchObject({
    type: "questions",
    questions: [{ id: "pick", allowCustom: true }],
  });
  for (const [value, expected] of [
    ["long", { action: "decline" }],
    ["new", { action: "accept", content: { pick_custom: "new" } }],
  ] as const)
    expect(
      acpRequestResponse("input", data, { type: "questions", answers: { pick: [value] } }),
    ).toEqual(expected);
});

test("a form without fields asks to accept, decline, or cancel", () => {
  const data = acpRequestData.parse({
    mode: "form",
    message: "Continue with the login?",
    requestedSchema: { type: "object", properties: {} },
  });
  const payload = normalizeAcpRequest("input", data);
  expect(payload).toMatchObject({ type: "approval", title: "Continue with the login?" });
  expect(denyOption(payload!)).toBe("decline");
  expect(acpRequestResponse("input", data, { type: "approval", optionId: "cancel" })).toEqual({
    action: "cancel",
  });
});

test("URL elicitations and forms with an unknown required field cannot be shown", () => {
  expect(
    normalizeAcpRequest(
      "input",
      acpRequestData.parse({ mode: "url", message: "Sign in", url: "https://example.com" }),
    ),
  ).toBeNull();
  expect(
    normalizeAcpRequest(
      "input",
      acpRequestData.parse({
        mode: "form",
        message: "Pick",
        requestedSchema: { properties: { file: { type: "_file" } }, required: ["file"] },
      }),
    ),
  ).toBeNull();
});

// claude-agent-acp's AskUserQuestion form (dist/elicitation.js askUserQuestionsToCreateRequest).
const askUserQuestion = acpRequestData.parse({
  sessionId: "s1",
  mode: "form",
  message: "Please answer the following questions.",
  requestedSchema: {
    type: "object",
    properties: {
      question_0: {
        type: "string",
        title: "Database",
        description: "Which database?",
        oneOf: [
          { const: "Postgres", title: "Postgres" },
          { const: "SQLite", title: "SQLite", description: "Local only" },
        ],
      },
      question_0_custom: { type: "string", title: "Other", description: "Type your own answer" },
      question_1: {
        type: "array",
        title: "Targets",
        description: "Where to ship?",
        items: {
          anyOf: [
            { const: "Web", title: "Web" },
            { const: "Desktop", title: "Desktop" },
          ],
        },
      },
      question_1_custom: { type: "string", title: "Other", description: "Add your own" },
    },
  },
});

test("an AskUserQuestion 'Other' field becomes the custom answer of its question", () => {
  expect(normalizeAcpRequest("input", askUserQuestion)).toEqual({
    type: "questions",
    title: "Please answer the following questions.",
    questions: [
      {
        id: "question_0",
        header: "Database",
        question: "Which database?",
        options: [
          { label: "Postgres", description: null },
          { label: "SQLite", description: "Local only" },
        ],
        multiSelect: false,
        allowCustom: true,
        optional: true,
      },
      {
        id: "question_1",
        header: "Targets",
        question: "Where to ship?",
        options: [
          { label: "Web", description: null },
          { label: "Desktop", description: null },
        ],
        multiSelect: true,
        allowCustom: true,
        optional: true,
      },
    ],
  });
  expect(
    acpRequestResponse("input", askUserQuestion, {
      type: "questions",
      answers: { question_0: ["MySQL"], question_1: ["Web", "Mobile"] },
    }),
  ).toEqual({
    action: "accept",
    content: { question_0_custom: "MySQL", question_1: ["Web"], question_1_custom: "Mobile" },
  });
  // Skipped questions are left out, as with the CLI's Skip.
  expect(
    acpRequestResponse("input", askUserQuestion, {
      type: "questions",
      answers: { question_0: ["Postgres"], question_1: [] },
    }),
  ).toEqual({ action: "accept", content: { question_0: "Postgres" } });
});

test("Antigravity ask_question forms order qN numerically and send native values and Other text", () => {
  const other = { type: "string", title: "Other" };
  const data = acpRequestData.parse({
    mode: "form",
    message: "The agent has 3 questions.",
    requestedSchema: {
      properties: {
        q1_other: other,
        q1: {
          type: "string",
          title: "Which deployment?",
          oneOf: [
            { const: "1", title: "Staging" },
            { const: "2", title: "Staging" },
          ],
        },
        q10: { type: "string", title: "Release?", oneOf: [{ const: "1", title: "Yes" }] },
        q2: {
          type: "array",
          title: "Which checks?",
          items: { anyOf: [{ const: "1", title: "Unit tests" }] },
        },
        q2_other: other,
      },
      required: ["q1"],
    },
  });
  const payload = normalizeAcpRequest("input", data, "antigravity");
  expect(payload).toMatchObject({
    type: "questions",
    questions: [
      {
        id: "q1",
        question: "Which deployment?",
        allowCustom: true,
        options: [{ label: "Staging" }, { label: "Staging (2)" }],
      },
      { id: "q2", question: "Which checks?", multiSelect: true, allowCustom: true },
      { id: "q10", optional: true },
    ],
  });
  const answer = (answers: Record<string, string[]>) =>
    acpRequestResponse("input", data, { type: "questions", answers }, "antigravity");
  expect(answer({ q1: ["Staging (2)"], q2: ["Unit tests", "Integration checks"] })).toEqual({
    action: "accept",
    content: { q1: "2", q2: ["1"], q2_other: "Integration checks" },
  });
  expect(answer({ q1: ["Canary"] })).toEqual({
    action: "accept",
    content: { q1_other: "Canary" },
  });
});

test("Antigravity Other companions and question headers are isolated from standard forms", () => {
  const data = acpRequestData.parse({
    mode: "form",
    requestedSchema: {
      properties: {
        q1_other: { type: "string", title: "Other" },
        q1: { type: "string", title: "Which plan?", enum: ["Small"] },
      },
      required: ["q1"],
    },
  });
  expect(normalizeAcpRequest("input", data)).toMatchObject({
    type: "questions",
    questions: [
      { id: "q1_other", header: "Other" },
      { id: "q1", header: "Which plan?", allowCustom: false },
    ],
  });
  expect(normalizeAcpRequest("input", data, "antigravity")).toMatchObject({
    type: "questions",
    questions: [{ id: "q1", header: "Question 1", question: "Which plan?", allowCustom: true }],
  });
  const response = { type: "questions" as const, answers: { q1: ["Large"] } };
  expect(acpRequestResponse("input", data, response)).toEqual({ action: "decline" });
  expect(acpRequestResponse("input", data, response, "antigravity")).toEqual({
    action: "accept",
    content: { q1_other: "Large" },
  });
});

// codex-acp's request_user_input form (dist/index.js buildUserInputSchema).
const userInput = acpRequestData.parse({
  sessionId: "s1",
  mode: "form",
  message: "Codex needs your input to continue.",
  requestedSchema: {
    type: "object",
    properties: {
      plan: {
        type: "string",
        title: "Which plan?",
        oneOf: [
          { const: "Small", title: "Small" },
          { const: "None of the above", title: "None of the above" },
        ],
        _meta: { codex: { isOther: true, isSecret: false } },
      },
      plan_note: {
        type: "string",
        title: "Additional answer or note",
        _meta: { codex: { questionId: "plan", role: "user_note", isSecret: false } },
      },
    },
    required: ["plan"],
  },
});

test("a Codex note field joins its required question, and typed text answers it", () => {
  const payload = normalizeAcpRequest("input", userInput)!;
  expect(payload).toMatchObject({
    type: "questions",
    questions: [{ id: "plan", allowCustom: true }],
  });
  expect(payload.type === "questions" && payload.questions).toHaveLength(1);
  expect(payload.type === "questions" && payload.questions[0]!.optional).toBeUndefined();
  expect(
    acpRequestResponse("input", userInput, {
      type: "questions",
      answers: { plan: ["Large, with backups"] },
    }),
  ).toEqual({ action: "accept", content: { plan_note: "Large, with backups" } });
  expect(
    acpRequestResponse("input", userInput, { type: "questions", answers: { plan: ["Small"] } }),
  ).toEqual({ action: "accept", content: { plan: "Small" } });
});

test("forms that ask for a secret cannot be shown", () => {
  const secret = acpRequestData.parse({
    mode: "form",
    message: "Sign in",
    requestedSchema: {
      properties: {
        code: { type: "string", title: "Code", _meta: { codex: { isSecret: true } } },
      },
    },
  });
  const apiKey = acpRequestData.parse({
    mode: "form",
    message: "Connect",
    requestedSchema: { properties: { key: { type: "string", title: "API key" } } },
  });
  for (const data of [secret, apiKey]) {
    expect(asksForSecret(data)).toBe(true);
    expect(normalizeAcpRequest("input", data)).toBeNull();
    for (const harness of ["claude", "codex", "opencode", "antigravity"] as const) {
      expect(normalizeAcpRequest("input", data, harness)).toBeNull();
    }
  }
  expect(asksForSecret(form)).toBe(false);
});

test("credential prompts in request text cannot open or answer a persisted form", () => {
  for (const text of [
    { message: "Enter your API key" },
    { title: "Enter your password" },
    { description: "Provide your private key" },
    { requestedSchema: { title: "Paste your access token" } },
  ]) {
    const data = acpRequestData.parse({
      mode: "form",
      ...text,
      requestedSchema: {
        ...text.requestedSchema,
        properties: { answer: { type: "string" } },
        required: ["answer"],
      },
    });
    expect(asksForSecret(data)).toBe(true);
    expect(normalizeAcpRequest("input", data)).toBeNull();
    expect(
      acpRequestResponse("input", data, {
        type: "questions",
        answers: { answer: ["synthetic-credential-only"] },
      }),
    ).toEqual({ action: "decline" });
  }
});
