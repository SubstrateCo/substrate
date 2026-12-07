import { z } from "zod";

const views = z.enum(["dashboard", "timeline", "people", "companies"]);
export type InteractionView = z.output<typeof views>;

export function interactionView(value?: string | null): InteractionView {
  return views.catch("dashboard").parse(value);
}
