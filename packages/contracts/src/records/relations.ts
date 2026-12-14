/**
 * How two records relate in `entity_links`.
 * - `related_to`: no direction.
 * - `blocks`, `duplicates`: task relations, from source to target.
 * - `created_from`: from a new record to the record a workflow created it from.
 */
export const relationTypes = ["related_to", "blocks", "duplicates", "created_from"] as const;
export type RelationType = (typeof relationTypes)[number];

export const relationDirections = ["outgoing", "incoming", "none"] as const;
export type RelationDirection = (typeof relationDirections)[number];
