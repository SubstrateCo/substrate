import { crmDeals } from "../schema";
import {
  dealHeader as storageHeader,
  dealHeaderOn as storageHeaderOn,
  dealProjection,
} from "./object";
export const dealHeader = storageHeader;
export const dealHeaderOn = storageHeaderOn;

/** A deal with its header fields under their API names. Join `dealHeader` to read it. */
export const dealRecord = dealProjection("crm", "full");

type Header = { ownerActorEntityId: string; archivedAt: Date | null };
export type DealRow = typeof crmDeals.$inferSelect & Header & { title: string };
