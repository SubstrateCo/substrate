import type {
  AgentQuestion,
  AgentRequestResponse,
  ApprovalOption,
  HarnessKind,
  NativeRequestPayload,
  NativeRequestKind,
} from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../../limits.ts";
import { z } from "zod";

const {
  titleMaxCharacters,
  detailMaxCharacters,
  approvalOptionIdMaxCharacters,
  approvalOptionLabelMaxCharacters,
  approvalOptionLimit,
  choiceLabelMaxCharacters,
  choiceDescriptionMaxCharacters,
  choiceLimit,
  questionKeyMaxCharacters,
  questionLimit,
  questionHeaderMaxCharacters,
  questionMaxCharacters,
} = runtimeLimits.requests;

const lenientText = z.string().nullish().catch(undefined);
const lenientTexts = z.array(z.string()).nullish().catch(undefined);
const acpEnumOption = z
  .looseObject({ const: lenientText, title: lenientText, description: lenientText })
  .catch({});
const acpEnumOptions = z.array(acpEnumOption).nullish().catch(undefined);
const acpProperty = z
  .looseObject({
    type: lenientText,
    title: lenientText,
    description: lenientText,
    enum: lenientTexts,
    oneOf: acpEnumOptions,
    items: z
      .looseObject({ type: lenientText, enum: lenientTexts, anyOf: acpEnumOptions })
      .nullish()
      .catch(undefined),
    /** codex-acp field markers (dist/index.js:41630, :41660-41661). */
    _meta: z
      .looseObject({
        codex: z
          .looseObject({
            role: lenientText,
            questionId: lenientText,
            isSecret: z.boolean().nullish().catch(undefined),
          })
          .nullish()
          .catch(undefined),
      })
      .nullish()
      .catch(undefined),
  })
  .catch({});
type AcpProperty = z.output<typeof acpProperty>;
const acpPermissionOption = z
  .looseObject({ optionId: lenientText, name: lenientText, kind: lenientText })
  .catch({});

const acpToolCall = z
  .looseObject({
    toolCallId: lenientText,
    title: lenientText,
    rawInput: z.json().optional().catch(undefined),
    locations: z
      .array(z.looseObject({ path: lenientText }).catch({}))
      .nullish()
      .catch(undefined),
  })
  .optional()
  .catch(undefined);
export const acpRequestData = z
  .looseObject({
    /** v1 permission subject. */
    toolCall: acpToolCall,
    /** v2 permission prompt: its own title, description, and a tool call or command subject. */
    title: lenientText,
    description: lenientText,
    subject: z
      .looseObject({ type: lenientText, toolCall: acpToolCall, command: lenientText })
      .nullish()
      .catch(undefined),
    options: z.array(acpPermissionOption).optional().catch(undefined),
    mode: lenientText,
    message: lenientText,
    requestedSchema: z
      .looseObject({
        title: lenientText,
        properties: z.record(z.string(), acpProperty).nullish().catch(undefined),
        required: lenientTexts,
      })
      .optional()
      .catch(undefined),
  })
  .catch({});
export type AcpRequestData = z.output<typeof acpRequestData>;

const string = (value: string | null | undefined) => (value?.trim() ? value : null);
const clip = (value: string, max: number) =>
  value.length > max ? value.slice(0, max - 1) + "…" : value;

function approve(
  title: string,
  detail: string | null,
  options: ApprovalOption[],
): NativeRequestPayload {
  return {
    type: "approval",
    title: clip(title, titleMaxCharacters),
    detail: detail && clip(detail, detailMaxCharacters),
    options,
  };
}

const acceptDecline = [
  { id: "accept", label: "Approve", style: "approve" as const },
  { id: "decline", label: "Decline", style: "deny" as const },
  { id: "cancel", label: "Stop the turn", style: "neutral" as const },
];

function permissionOptions(data: AcpRequestData) {
  const options = (data.options ?? []).flatMap((option) => {
    const id = string(option.optionId);
    if (!id || id.length > approvalOptionIdMaxCharacters) return [];
    return [
      {
        id,
        label: clip(string(option.name) ?? id, approvalOptionLabelMaxCharacters),
        kind: string(option.kind) ?? "",
      },
    ];
  });
  const pick = (once: string, prefix: string) =>
    options.find((option) => option.kind === once) ??
    options.find((option) => option.kind.startsWith(prefix));
  const allow = pick("allow_once", "allow_");
  const reject = pick("reject_once", "reject_");
  return options.slice(0, approvalOptionLimit).map(({ id, label }) => {
    let style: ApprovalOption["style"] = "neutral";
    if (id === allow?.id) style = "approve";
    else if (id === reject?.id) style = "deny";
    return { id, label, style };
  });
}

const commandInput = z.looseObject({ command: z.string().trim().min(1) });
const antigravityMcpInput = z.object({
  ServerName: z.string().trim().min(1),
  ToolName: z.string().trim().min(1),
  Arguments: z.json(),
});

function permissionDetail(call: NonNullable<AcpRequestData["toolCall"]>, harness?: HarnessKind) {
  const input = call.rawInput;
  if (harness === "antigravity" && call.title?.startsWith("MCP Tool ")) {
    const mcp = antigravityMcpInput.safeParse(input);
    if (mcp.success) {
      const { ServerName, ToolName, Arguments } = mcp.data;
      return `Server: ${ServerName}\nTool: ${ToolName}\nArguments: ${JSON.stringify(Arguments, null, 2)}`;
    }
  }
  const command = commandInput.safeParse(input);
  if (command.success) return command.data.command;
  const paths = (call.locations ?? []).flatMap((location) => string(location.path) ?? []);
  if (paths.length) return paths.join("\n");
  return input === undefined ? null : JSON.stringify(input, null, 2);
}

type FormChoice = { label: string; value: string; description: string | null };

// The shared question payload identifies choices by their visible labels.
function distinguishChoices(choices: FormChoice[]) {
  const reserved = new Set(choices.map(({ label }) => label));
  const shown = new Set<string>();
  return choices.map((choice) => {
    let label = choice.label;
    for (
      let index = 2;
      shown.has(label) || (label !== choice.label && reserved.has(label));
      index++
    ) {
      const suffix = ` (${index})`;
      label = clip(choice.label, choiceLabelMaxCharacters - suffix.length) + suffix;
    }
    shown.add(label);
    return { ...choice, label };
  });
}

/** agy carries single-choice native questions on session/request_permission. */
function antigravityQuestionId(data: AcpRequestData, harness?: HarnessKind) {
  if (harness !== "antigravity") return undefined;
  const id = (data.toolCall ?? data.subject?.toolCall)?.toolCallId;
  return id?.startsWith("interaction_") ? id : undefined;
}

function nativeQuestionChoices(data: AcpRequestData): FormChoice[] {
  const options = data.options ?? [];
  if (options.length > choiceLimit) return [];
  const ids = new Set<string>();
  const choices: FormChoice[] = [];
  for (const option of options) {
    const value = string(option.optionId);
    if (!value || ids.has(value)) return [];
    ids.add(value);
    choices.push({
      value,
      label: clip(string(option.name) ?? value, choiceLabelMaxCharacters),
      description: null,
    });
  }
  return distinguishChoices(choices);
}

type FormField = {
  key: string;
  required: boolean;
  type: "string" | "number" | "integer" | "boolean" | "array";
  title: string | null;
  description: string | null;
  choices: FormChoice[];
  companion: string | null;
};

// Form mode must not collect secrets: the answer is stored on the server and shown on every
// device. The same test as opencode's ACP client (packages/cli/src/acp/elicitation.ts).
const credential = /password|passphrase|secret|token|api[_ -]?key|credential|private[_ -]?key/i;

function secretField(key: string, property: AcpProperty) {
  if (property._meta?.codex?.isSecret === true) return true;
  return [key, property.title, property.description].some((text) => credential.test(text ?? ""));
}

export function asksForSecret(data: AcpRequestData) {
  return Object.entries(data.requestedSchema?.properties ?? {}).some(([key, property]) =>
    secretField(key, property),
  );
}

// agy ask_question names choice fields qN and their custom answers qN_other.
const antigravityFormKey = /^q\d+$/;
const antigravityOtherKey = /^(q\d+)_other$/;

/**
 * The select field that a free-text field gives an own answer to, or null. claude-agent-acp
 * follows each AskUserQuestion field `question_<n>` with `question_<n>_custom`
 * (dist/elicitation.js:94-95, :151). codex-acp marks its note field with role "user_note" and
 * the question's ID (dist/index.js:41660).
 */
function companionTarget(key: string, property: AcpProperty, harness?: HarnessKind) {
  const codex = property._meta?.codex;
  if (codex?.role === "user_note") return string(codex.questionId);
  if (harness === "antigravity" && property.title === "Other") {
    const target = antigravityOtherKey.exec(key)?.[1];
    if (target) return target;
  }
  return key.endsWith("_custom") ? key.slice(0, -"_custom".length) : null;
}

function formChoices(
  values: string[] | null | undefined,
  titled: z.output<typeof acpEnumOptions>,
): FormChoice[] {
  const choices = titled?.length
    ? titled.flatMap((option) => {
        const value = string(option.const);
        return value
          ? [
              {
                label: clip(string(option.title) ?? value, choiceLabelMaxCharacters),
                value,
                description:
                  string(option.description)?.slice(0, choiceDescriptionMaxCharacters) ?? null,
              },
            ]
          : [];
      })
    : (values ?? []).flatMap((value) =>
        string(value)
          ? [{ label: clip(value, choiceLabelMaxCharacters), value, description: null }]
          : [],
      );
  return choices.slice(0, choiceLimit);
}

function formFields(data: AcpRequestData, harness?: HarnessKind): FormField[] | null {
  if (data.mode && data.mode !== "form") return null;
  const schema = data.requestedSchema;
  if (!schema) return null;
  const required = new Set(schema.required ?? []);
  const fields: FormField[] = [];
  const properties = Object.entries(schema.properties ?? {});
  if (harness === "antigravity") {
    // Look up the parent before its optional Other field, regardless of property order.
    properties.sort(
      ([left], [right]) =>
        Number(antigravityOtherKey.test(left)) - Number(antigravityOtherKey.test(right)),
    );
  }
  for (const [key, property] of properties) {
    if (secretField(key, property)) return null;
    const field = {
      key,
      required: required.has(key),
      title: string(property.title),
      description: string(property.description),
      companion: null,
    };
    const type = property.type;
    if (key.length > questionKeyMaxCharacters || !key.trim()) {
      if (field.required) return null;
    } else if (type === "string") {
      const choices = formChoices(property.enum, property.oneOf);
      const target = companionTarget(key, property, harness);
      const parent = target === null ? undefined : fields.find((entry) => entry.key === target);
      const freeText = !choices.length && !field.required;
      if (freeText && parent?.choices.length && !parent.companion) parent.companion = key;
      else fields.push({ ...field, type, choices });
    } else if (type === "number" || type === "integer" || type === "boolean")
      fields.push({ ...field, type, choices: [] });
    else if (type === "array" && property.items) {
      const choices = formChoices(property.items.enum, property.items.anyOf);
      if (choices.length) fields.push({ ...field, type, choices });
      else if (field.required) return null;
    } else if (field.required) return null;
  }
  if (fields.length > questionLimit) return null;
  if (harness === "antigravity" && fields.every((field) => antigravityFormKey.test(field.key))) {
    fields.sort((left, right) => Number(left.key.slice(1)) - Number(right.key.slice(1)));
    fields.forEach((field, index) => {
      field.choices = distinguishChoices(field.choices);
      if (field.title && !field.description) {
        field.description = field.title;
        field.title = `Question ${index + 1}`;
      }
    });
  }
  return fields;
}

const yesNo = [
  { label: "Yes", description: null },
  { label: "No", description: null },
];

/** Converts an ACP request into the shared request shape, or null when it cannot be shown. */
export function normalizeAcpRequest(
  kind: NativeRequestKind,
  data: AcpRequestData,
  harness?: HarnessKind,
): NativeRequestPayload | null {
  if (kind === "permission") {
    const call = data.toolCall ?? data.subject?.toolCall ?? {};
    const questionId = antigravityQuestionId(data, harness);
    if (questionId) {
      const choices = nativeQuestionChoices(data);
      if (!choices.length || questionId.length > questionKeyMaxCharacters) return null;
      return {
        type: "questions",
        title: "The agent has a question",
        questions: [
          {
            id: questionId,
            header: "Question",
            question: clip(string(call.title) ?? "Choose an option.", questionMaxCharacters),
            options: choices.map(({ label, description }) => ({ label, description })),
            multiSelect: false,
            allowCustom: false,
          },
        ],
      };
    }
    const options = permissionOptions(data);
    if (!options.length) return null;
    const detail =
      string(data.subject?.command) ?? permissionDetail(call, harness) ?? string(data.description);
    return approve(
      string(data.title) ?? string(call.title) ?? "Allow this action?",
      detail,
      options,
    );
  }
  const fields = formFields(data, harness);
  if (!fields) return null;
  const title = string(data.message) ?? string(data.requestedSchema?.title);
  if (!fields.length) return approve(title ?? "The agent asks to continue", null, acceptDecline);
  return {
    type: "questions",
    title: clip(title ?? "The agent has a question", titleMaxCharacters),
    questions: fields.map((field) => {
      const question: AgentQuestion = {
        id: field.key,
        header: clip(field.title ?? field.key, questionHeaderMaxCharacters),
        question: clip(field.description ?? field.title ?? field.key, questionMaxCharacters),
        options:
          field.type === "boolean"
            ? yesNo
            : field.choices.map(({ label, description }) => ({ label, description })),
        multiSelect: field.type === "array",
        allowCustom:
          field.companion !== null || (field.type !== "boolean" && field.choices.length === 0),
      };
      if (!field.required) question.optional = true;
      return question;
    }),
  };
}

type ElicitationValue = string | number | boolean | string[];

/**
 * What the ACP adapter's respond() accepts: the selected permission optionId (null cancels the
 * request), or an elicitation response. The adapter validates it again.
 */
export type AcpResponse =
  | string
  | null
  | { action: "accept"; content: Record<string, ElicitationValue> }
  | { action: string };

function fieldValue(field: FormField, values: string[]): ElicitationValue | undefined {
  const chosen = (label: string) => field.choices.find((choice) => choice.label === label)?.value;
  const first = values.at(0);
  if (first === undefined) return undefined;
  switch (field.type) {
    case "array": {
      const selected = values.flatMap((label) => chosen(label) ?? []);
      return selected.length ? selected : undefined;
    }
    case "boolean":
      if (first === "Yes") return true;
      return first === "No" ? false : undefined;
    case "number":
    case "integer": {
      if (!first.trim()) return undefined;
      const number = Number(first);
      if (!Number.isFinite(number)) return undefined;
      return field.type === "integer" && !Number.isInteger(number) ? undefined : number;
    }
    case "string":
      return field.choices.length ? chosen(first) : first;
  }
}

/**
 * Converts a shared answer to the value the ACP adapter's respond() accepts. Empty answers, as on
 * expiry, and answers that miss a required field decline the form. Typed text for a select field
 * with a companion goes to the companion field and counts as an answer.
 */
export function acpRequestResponse(
  kind: NativeRequestKind,
  data: AcpRequestData,
  response: AgentRequestResponse,
  harness?: HarnessKind,
): AcpResponse {
  const questionId = kind === "permission" ? antigravityQuestionId(data, harness) : undefined;
  if (questionId) {
    if (response.type !== "questions" || !Object.hasOwn(response.answers, questionId)) return null;
    const answers = response.answers[questionId];
    if (answers.length !== 1) return null;
    return nativeQuestionChoices(data).find((choice) => choice.label === answers[0])?.value ?? null;
  }
  if (response.type === "approval")
    return kind === "permission" ? response.optionId : { action: response.optionId };
  if (kind === "permission") return null;
  const fields = formFields(data, harness) ?? [];
  if (!Object.keys(response.answers).length) return { action: "decline" };
  const content: Record<string, ElicitationValue> = {};
  for (const field of fields) {
    const answers = response.answers[field.key] ?? [];
    const offered = (answer: string) => field.choices.some((choice) => choice.label === answer);
    const value = fieldValue(field, field.companion ? answers.filter(offered) : answers);
    const typed = field.companion
      ? answers
          .filter((answer) => !offered(answer))
          .join("\n")
          .trim()
      : "";
    if (value !== undefined) content[field.key] = value;
    if (typed && field.companion) content[field.companion] = typed;
    if (value === undefined && !typed && field.required) return { action: "decline" };
  }
  return { action: "accept", content };
}
