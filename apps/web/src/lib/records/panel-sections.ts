export type PanelSectionId =
  | "subtasks"
  | "taskLinks"
  | "contactMethods"
  | "related"
  | "interactions"
  | "meetings"
  | "followUps"
  | "guests"
  | "attachments"
  | "sourceFiles"
  | "discussion"
  | "relatedDiscussions"
  | "links"
  | "activity";

export const sectionStates = ["open", "collapsed", "hidden"] as const;
export type SectionState = (typeof sectionStates)[number];

/** Saved choices by panel type, then section. A missing entry uses the section's default. */
export type SavedPanelSections = Partial<Record<string, Partial<Record<string, SectionState>>>>;

type PanelSectionEntry = { id: PanelSectionId; label: string };

/**
 * The record panels whose sections the person can fold, hide, and show again, with each panel's
 * sections in the order it shows them. Labels match the section headings.
 */
export const panelSections = {
  task: [
    { id: "subtasks", label: "Subtasks" },
    { id: "taskLinks", label: "Linked tasks" },
    { id: "attachments", label: "Attachments" },
    { id: "sourceFiles", label: "Source message files" },
    { id: "discussion", label: "Discussion" },
    { id: "relatedDiscussions", label: "Related discussions" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Task activity" },
  ],
  contact: [
    { id: "contactMethods", label: "Contact methods" },
    { id: "related", label: "Companies and deals" },
    { id: "interactions", label: "Interaction history" },
    { id: "meetings", label: "Meetings" },
    { id: "followUps", label: "Follow-ups" },
    { id: "attachments", label: "Attachments" },
    { id: "discussion", label: "Discussion" },
    { id: "relatedDiscussions", label: "Related discussions" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Activity" },
  ],
  company: [
    { id: "related", label: "People and deals" },
    { id: "followUps", label: "Follow-ups" },
    { id: "interactions", label: "Customer interactions" },
    { id: "attachments", label: "Attachments" },
    { id: "discussion", label: "Discussion" },
    { id: "relatedDiscussions", label: "Related discussions" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Activity" },
  ],
  deal: [
    { id: "followUps", label: "Follow-ups" },
    { id: "interactions", label: "Customer interactions" },
    { id: "attachments", label: "Attachments" },
    { id: "discussion", label: "Discussion" },
    { id: "relatedDiscussions", label: "Related discussions" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Activity" },
  ],
  interaction: [
    { id: "followUps", label: "Follow-ups" },
    { id: "attachments", label: "Attachments" },
    { id: "discussion", label: "Discussion" },
    { id: "relatedDiscussions", label: "Source messages" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Activity" },
  ],
  calendar_event: [
    { id: "guests", label: "Guests" },
    { id: "attachments", label: "Attachments" },
    { id: "discussion", label: "Discussion" },
    { id: "related", label: "Related records" },
    { id: "links", label: "Linked records" },
    { id: "activity", label: "Activity" },
  ],
} satisfies Record<string, readonly PanelSectionEntry[]>;

export type RecordPanelType = keyof typeof panelSections;

export const panelNouns: Record<RecordPanelType, string> = {
  task: "task",
  contact: "contact",
  company: "company",
  deal: "deal",
  interaction: "interaction",
  calendar_event: "event",
};

/**
 * Activity repeats what the panel already shows (the current properties, the listed
 * interactions), so it starts folded. Every other section starts open.
 */
export function defaultSectionState(id: PanelSectionId): SectionState {
  return id === "activity" ? "collapsed" : "open";
}

export function sectionState(
  saved: SavedPanelSections,
  type: RecordPanelType,
  id: PanelSectionId,
): SectionState {
  return saved[type]?.[id] ?? defaultSectionState(id);
}

/** Saves one choice. A choice equal to the default is dropped, so later default changes apply. */
export function withSectionState(
  saved: SavedPanelSections,
  type: RecordPanelType,
  id: PanelSectionId,
  state: SectionState,
): SavedPanelSections {
  const { [id]: _previous, ...others } = saved[type] ?? {};
  const sections = state === defaultSectionState(id) ? others : { ...others, [id]: state };
  const { [type]: _type, ...types } = saved;
  return Object.keys(sections).length ? { ...types, [type]: sections } : types;
}

export function withoutPanelChoices(
  saved: SavedPanelSections,
  type: RecordPanelType,
): SavedPanelSections {
  const { [type]: _type, ...types } = saved;
  return types;
}
