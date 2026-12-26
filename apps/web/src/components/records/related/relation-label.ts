import type { RelationDirection } from "@substrate/contracts/records/relations";

// oxlint-disable-next-line deslop/prefer-literal-union -- Structural relation names are adapter-owned strings, not only entity-link relations.
export function relationLabel(relation: string, direction?: RelationDirection) {
  if (relation === "related_to") return "Related record";
  if (relation === "created_from")
    return direction === "incoming" ? "Created from this record" : "Created from";
  const words = relation.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The caption under a related row. In a section of one kind the icons already show the kind, so a
 * caption that only names the kind, or a plain link, is dropped; a real relation stays.
 */
export function relationCaption(
  record: { relation: string; direction?: RelationDirection; label?: string },
  kindLabel: string,
  oneKind: boolean,
) {
  if (record.label) return record.label;
  const label = relationLabel(record.relation, record.direction);
  if (oneKind && (record.relation === "related_to" || label === kindLabel)) return undefined;
  return label;
}
