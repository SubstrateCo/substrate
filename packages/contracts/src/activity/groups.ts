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

/** What each group delivers, in the words an agent reads in a subscription's result. */
export const eventGroupMeanings: Record<EventGroup, string> = {
  lifecycle: "a record is created, archived or restored",
  responsibility: "who is responsible changes",
  progress: "a status or a stage changes, including completed, won and lost",
  content: "fields are edited",
  related: "links, follow-ups and related items change",
  comments: "a message arrives in the record's discussion",
};
/** The groups an activity action can map into. */
export type ActivityEventGroup = Exclude<EventGroup, "comments">;
