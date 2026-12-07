import { recordTypesWith } from "../records/registry.ts";

/** Record types a message can mention: every type that people link to messages. */
export const referenceEntityKinds = recordTypesWith("context", "link");
export type ReferenceEntityKind = (typeof referenceEntityKinds)[number];
const nonEntityKinds = ["person", "agent", "channel", "thread"] as const;
/** Kinds a message reference can name. The server resolves each one with the reader's access. */
export type ReferenceKind = ReferenceEntityKind | (typeof nonEntityKinds)[number];
export const referenceKinds: readonly [ReferenceKind, ...ReferenceKind[]] = [
  ...nonEntityKinds,
  ...referenceEntityKinds,
];

/** True when `kind` names a record type rather than a person, agent or conversation. */
export function isReferenceEntityKind(kind: string): kind is ReferenceEntityKind {
  return referenceEntityKinds.some((entityKind) => entityKind === kind);
}

/**
 * A mention token, `@[<kind>:<uuid>]`. The pattern is global: use it with `matchAll` and `replace`,
 * which do not keep its position between calls.
 */
export const referenceTokenPattern = new RegExp(
  `@\\[(${referenceKinds.join("|")}):([0-9a-f-]{36})\\]`,
  "gi",
);

/** The token kind in a pattern match, or undefined when it names no kind. */
export function referenceKindOf(text: string): ReferenceKind | undefined {
  const lower = text.toLowerCase();
  return referenceKinds.find((kind) => kind === lower);
}

export function referenceToken(kind: ReferenceKind, id: string): string {
  return `@[${kind}:${id}]`;
}

/** The text with each mention token replaced by "[Reference]", for plain previews. */
export function plainReferenceText(text: string): string {
  return text.replace(/@\[[^\]]+\]/g, "[Reference]");
}

/** A picker tab: one kind, or "all" for a mixed list. */
export type ReferenceTab = ReferenceKind | "all";

export type ReferenceQuery = {
  start: number;
  end: number;
  trigger: "@" | "#";
  kind: ReferenceTab;
  query: string;
};

// "user:" and "agent:" pick people and agents, and a record type name picks that type.
const mentionPrefix = new RegExp(`^(user|agent|${referenceEntityKinds.join("|")})s?:`, "i");
const triggerThenUpToFourWords = /(?:^|\s)([@#])((?:[^\s@#[\]]+(?: [^\s@#[\]]+){0,3} ?)?)$/;

function endsInsideMarkdownCode(text: string) {
  return (
    (text.match(/```|~~~/g)?.length ?? 0) % 2 === 1 ||
    (text.split("\n").at(-1)!.match(/`/g)?.length ?? 0) % 2 === 1
  );
}

/** The `@` or `#` query that ends at the caret, or null when the caret is not in one. */
export function referenceQuery(draft: string, caret: number): ReferenceQuery | null {
  if (caret < 0) return null;
  const before = draft.slice(0, caret);
  if (endsInsideMarkdownCode(before)) return null;
  const match = triggerThenUpToFourWords.exec(before);
  if (!match) return null;
  const trigger = match[1] === "#" ? "#" : "@";
  const text = match[2]!;
  if (trigger === "#" && text.includes(" ")) return null;
  const prefix = (trigger === "#" ? /^(channel|thread)s?:/i : mentionPrefix).exec(text);
  let kind: ReferenceTab = trigger === "#" ? "channel" : "all";
  if (prefix) {
    const name = prefix[1]!.toLowerCase();
    kind = name === "user" ? "person" : (referenceKindOf(name) ?? kind);
  }
  return {
    start: caret - text.length - 1,
    end: caret,
    trigger,
    kind,
    query: (prefix ? text.slice(prefix[0].length) : text).trim(),
  };
}

export type MessageReferencePurpose = "source" | "mention" | "association";

type WorkLink = { entityId: string; purpose: MessageReferencePurpose; canRemove: boolean };

/**
 * The work to list under a message. Mentions already show as chips in the body, so they are not
 * repeated. A record linked for several reasons shows once: it says "Created here" when the
 * message created it, and it can be unlinked when any of its links can.
 */
export function attachedWork<T extends WorkLink>(links: readonly T[]) {
  const byEntity = new Map<string, T>();
  for (const link of links) {
    if (link.purpose === "mention") continue;
    const seen = byEntity.get(link.entityId);
    byEntity.set(
      link.entityId,
      seen
        ? {
            ...seen,
            purpose: seen.purpose === "source" ? seen.purpose : link.purpose,
            canRemove: seen.canRemove || link.canRemove,
          }
        : link,
    );
  }
  return [...byEntity.values()];
}
