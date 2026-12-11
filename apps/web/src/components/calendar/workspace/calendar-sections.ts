export const calendarSections = ["calendar", "settings"] as const;
export type CalendarSection = (typeof calendarSections)[number];
