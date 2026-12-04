import { headerAlias, headerOn } from "../../../core/entities/header";
import { crmDeals } from "../schema";
import { getTableColumns, sql } from "drizzle-orm";

export const dealHeader = headerAlias("deal_header");
export const dealHeaderOn = headerOn(dealHeader, crmDeals);

// Every deal has an owner, so the responsible actor is never null for it.
const owner = sql<string>`${dealHeader.responsibleActorEntityId}`.mapWith(
  dealHeader.responsibleActorEntityId,
);

/** A deal with its header fields under their API names. Join `dealHeader` to read it. */
export const dealRecord = {
  ...getTableColumns(crmDeals),
  title: dealHeader.title,
  ownerActorEntityId: owner,
  archivedAt: dealHeader.archivedAt,
};

type Header = { ownerActorEntityId: string; archivedAt: Date | null };
export type DealRow = typeof crmDeals.$inferSelect & Header & { title: string };
