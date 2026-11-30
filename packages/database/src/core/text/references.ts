import {
  referenceKindOf,
  referenceKinds,
  referenceTokenPattern,
  type ReferenceKind,
} from "@substrate/contracts/messaging/references";

import { ValidationError } from "../../errors";

export type Reference = { kind: ReferenceKind; id: string };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function invalidReference(text: string) {
  const found = /@\[[^\]\s]{0,60}\]?/.exec(text)?.[0] ?? "@[";
  return new ValidationError(
    `Invalid reference ${found}. Write a mention as @[kind:id] with the record's ID, where kind is one of: ${referenceKinds.join(", ")}. Write anything else as plain text.`,
  );
}

export function messageReferences(body: string): Reference[] {
  const result = new Map<string, Reference>();
  for (const match of body.matchAll(referenceTokenPattern)) {
    const kind = referenceKindOf(match[1]!);
    if (!kind || !uuidPattern.test(match[2]!)) throw invalidReference(match[0]);
    const id = match[2]!.toLowerCase();
    result.set(`${kind}:${id}`, { kind, id });
  }
  const rest = body.replace(referenceTokenPattern, "");
  if (rest.includes("@[")) throw invalidReference(rest.slice(rest.indexOf("@[")));
  if (result.size > 25) throw new ValidationError("At most 25 references are allowed.");
  return [...result.values()];
}
