import { z } from "zod";

/** Collection filters kept in the URL, so they survive reload and back navigation. */
export const recordCollectionSearch = z.object({
  search: z.string().max(200).optional(),
  archived: z.boolean().optional(),
  dealView: z.enum(["pipeline", "list"]).optional(),
});

export type RecordCollectionFilters = z.output<typeof recordCollectionSearch>;

export function isPipelineView({
  archived,
  dealView = "pipeline",
}: Pick<RecordCollectionFilters, "archived" | "dealView">) {
  return !archived && dealView === "pipeline";
}
