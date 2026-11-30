import { contextEntityTypes } from "@substrate/contracts/context/input";

export const messageRecordSections = {
  company: "companies",
  contact: "contacts",
  deal: "deals",
} as const;

export const messageCreationKinds = contextEntityTypes.filter(
  (kind): kind is keyof typeof messageRecordSections => Object.hasOwn(messageRecordSections, kind),
);
