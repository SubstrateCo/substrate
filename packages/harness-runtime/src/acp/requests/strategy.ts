import { runtimeLimits } from "../../limits.ts";
import type { McpToolEndpoint } from "../../mcp/mcp.ts";
import type { AcpProperty, AcpRequestData, FormField } from "./requests.ts";

export interface AcpRequestStrategy {
  permissionApproval?(data: AcpRequestData): string | undefined;
  hostToolApproval?(data: AcpRequestData, host: McpToolEndpoint): string | undefined;
  permissionQuestionId?(data: AcpRequestData): string | undefined;
  permissionDetail?(call: NonNullable<AcpRequestData["toolCall"]>): string | undefined;
  companionTarget?(key: string, property: AcpProperty): string | undefined;
  prepareProperties?(properties: [string, AcpProperty][]): void;
  prepareFields?(fields: FormField[]): void;
}

export const standardRequests: AcpRequestStrategy = {};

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
