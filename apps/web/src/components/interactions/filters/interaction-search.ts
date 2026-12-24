import {
  interactionDirectory,
  interactionTimeline,
  type InteractionDirectory,
} from "@substrate/contracts/context/interactions";

import { interactionLoggedBy, interactionProfileTabs } from "../interaction-types";
import { z } from "zod";

const directory = interactionDirectory.shape;
const timeline = interactionTimeline.shape;

export const interactionSearch = z
  .object({
    loggedBy: z.enum(interactionLoggedBy).optional().default("me"),
    profileId: z.uuid().optional(),
    recordId: z.uuid().optional(),
    tab: z.enum(interactionProfileTabs).optional().catch(undefined),
    // Search keys share one type across routes, so these names differ from the tasks route's.
    profileScope: timeline.scope,
    search: z.string().max(200).optional(),
    kind: timeline.kind.catch(undefined),
    origin: timeline.origin.catch(undefined),
    repeat: z.boolean().optional().catch(undefined),
    countOperator: directory.countOperator.catch(undefined),
    count: directory.count.catch(undefined),
    countUntil: directory.countUntil.catch(undefined),
    directorySort: directory.sort.catch(undefined),
  })
  .overwrite((params) => {
    const { countOperator, count, countUntil } = params;
    if (countOperator && count !== undefined) {
      if (countOperator !== "between") return { ...params, countUntil: undefined };
      if (countUntil !== undefined && countUntil >= count) return params;
    }
    return { ...params, countOperator: undefined, count: undefined, countUntil: undefined };
  });

type DirectoryFilters = Pick<
  z.output<typeof interactionSearch>,
  "repeat" | "countOperator" | "count" | "countUntil"
>;

export function directoryFilters(
  type: InteractionDirectory["type"],
  { repeat, countOperator, count, countUntil }: DirectoryFilters,
): DirectoryFilters {
  return type === "companies" ? { repeat } : { countOperator, count, countUntil };
}
