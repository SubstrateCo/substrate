import type { ReferenceKind } from "@substrate/contracts/messaging/references";

export function referenceKey(kind: ReferenceKind, id: string): string {
  return `${kind}:${id}`;
}

export function plainReferenceText(text: string): string {
  return text.replace(/@\[[^\]]+\]/g, "[Reference]");
}
