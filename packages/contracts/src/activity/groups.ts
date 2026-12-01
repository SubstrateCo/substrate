/**
 * Stable names for kinds of record events that agents subscribe to. Each activity action maps
 * into one group; `comments` is a message in the record's discussion, not an activity action.
 */
export const eventGroups = [
  "lifecycle",
  "responsibility",
  "progress",
  "content",
  "related",
  "comments",
] as const;
export type EventGroup = (typeof eventGroups)[number];

/** The groups an activity action can map into. */
export type ActivityEventGroup = Exclude<EventGroup, "comments">;
