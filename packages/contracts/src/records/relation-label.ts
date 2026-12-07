// oxlint-disable-next-line deslop/prefer-literal-union -- Structural relation names are adapter-owned strings, not only entity-link relations.
export function relationLabel(relation: string, direction?: "none" | "incoming" | "outgoing") {
  if (relation === "related_to") return "Related record";
  if (relation === "created_from")
    return direction === "incoming" ? "Created from this record" : "Created from";
  const words = relation.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
