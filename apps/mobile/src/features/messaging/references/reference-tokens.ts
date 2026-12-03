import {
  referenceKindOf,
  referenceTokenPattern,
  type ReferenceKind,
} from "@substrate/contracts/messaging/references";

export function referenceKey(kind: ReferenceKind, id: string): string {
  return `${kind}:${id}`;
}

export type BodySegment =
  | { type: "text"; text: string }
  | { type: "reference"; kind: ReferenceKind; id: string };

export function bodySegments(body: string): BodySegment[] {
  const segments: BodySegment[] = [];
  let offset = 0;
  for (const match of body.matchAll(referenceTokenPattern)) {
    if (match.index > offset)
      segments.push({ type: "text", text: body.slice(offset, match.index) });
    const kind = referenceKindOf(match[1]!);
    if (kind) segments.push({ type: "reference", kind, id: match[2]!.toLowerCase() });
    offset = match.index + match[0].length;
  }
  if (offset < body.length) segments.push({ type: "text", text: body.slice(offset) });
  return segments;
}
