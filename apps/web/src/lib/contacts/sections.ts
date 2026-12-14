export const contactsSections = ["people", "companies"] as const;
export type ContactsSection = (typeof contactsSections)[number];
