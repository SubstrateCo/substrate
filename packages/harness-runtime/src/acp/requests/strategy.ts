import { runtimeLimits } from "../../limits.ts";
import type { McpToolEndpoint } from "../../mcp/mcp.ts";
import type { AcpProperty, AcpRequestData, FormField } from "./requests.ts";
import { z } from "zod";

export interface AcpRequestStrategy {
  hostToolApproval?(data: AcpRequestData, host: McpToolEndpoint): string | undefined;
  permissionQuestionId?(data: AcpRequestData): string | undefined;
  permissionDetail?(call: NonNullable<AcpRequestData["toolCall"]>): string | undefined;
  companionTarget?(key: string, property: AcpProperty): string | undefined;
  prepareProperties?(properties: [string, AcpProperty][]): void;
  prepareFields?(fields: FormField[]): void;
}

export const standardRequests: AcpRequestStrategy = {};

const antigravityMcpInput = z.object({
  ServerName: z.string().trim().min(1),
  ToolName: z.string().trim().min(1),
  Arguments: z.json(),
});

// agy ask_question names choice fields qN and their custom answers qN_other.
const antigravityFormKey = /^q\d+$/;
const antigravityOtherKey = /^(q\d+)_other$/;

export const clip = (value: string, max: number) =>
  value.length > max ? value.slice(0, max - 1) + "…" : value;

// The shared question payload identifies choices by their visible labels.
export function distinguishChoices<T extends { label: string }>(choices: T[]): T[] {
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
      const max = runtimeLimits.requests.choiceLabelMaxCharacters - suffix.length;
      label = clip(choice.label, max) + suffix;
    }
    shown.add(label);
    return { ...choice, label };
  });
}

export const antigravityRequests: AcpRequestStrategy = {
  hostToolApproval(data, host) {
    if (data.subject && (data.subject.type !== "tool_call" || data.subject.command)) return;
    const call = data.toolCall ?? data.subject?.toolCall;
    if (!call?.toolCallId || call.kind === "execute" || this.permissionQuestionId?.(data)) return;
    // agy names the operation in the permission title and sends its arguments directly.
    // Match the full leased tool name and schema so a command title alone cannot grant access.
    const tool = host.tools.find((name) => call.title === `Run mcp_${host.server.name}_${name}`);
    if (!tool || !host.config(tool).inputSchema.safeParse(call.rawInput).success) return;
    const once = data.options?.filter((option) => option.kind === "allow_once");
    if (once?.length === 1) return once[0]?.optionId ?? undefined;
  },
  // agy carries single-choice native questions on session/request_permission.
  permissionQuestionId(data) {
    const id = (data.toolCall ?? data.subject?.toolCall)?.toolCallId;
    return id?.startsWith("interaction_") ? id : undefined;
  },
  permissionDetail(call) {
    if (!call.title?.startsWith("MCP Tool ")) return undefined;
    const mcp = antigravityMcpInput.safeParse(call.rawInput);
    if (!mcp.success) return undefined;
    const { ServerName, ToolName, Arguments } = mcp.data;
    return `Server: ${ServerName}\nTool: ${ToolName}\nArguments: ${JSON.stringify(Arguments, null, 2)}`;
  },
  companionTarget(key, property) {
    return property.title === "Other" ? antigravityOtherKey.exec(key)?.[1] : undefined;
  },
  prepareProperties(properties) {
    // Look up the parent before its optional Other field, regardless of property order.
    properties.sort(
      ([left], [right]) =>
        Number(antigravityOtherKey.test(left)) - Number(antigravityOtherKey.test(right)),
    );
  },
  prepareFields(fields) {
    if (!fields.every((field) => antigravityFormKey.test(field.key))) return;
    fields.sort((left, right) => Number(left.key.slice(1)) - Number(right.key.slice(1)));
    fields.forEach((field, index) => {
      field.choices = distinguishChoices(field.choices);
      if (field.title && !field.description) {
        field.description = field.title;
        field.title = `Question ${index + 1}`;
      }
    });
  },
};
