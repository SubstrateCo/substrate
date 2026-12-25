import {
  interactionFields,
  type InteractionPeriod,
  type InteractionProfileType,
  type InteractionTimeline,
} from "@substrate/contracts/context/interactions";

import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { parseInput } from "../../../core/validation";
import { companyInteractionScope } from "./company-scope";
import { createInteraction } from "./create-interaction";
import { contextInteractionActions } from "./interaction-actions";
import { interactionCalendarFilter } from "./interaction-calendar-filter";
import { interactionDirectoryPage } from "./interaction-directory";
import { publishInteraction } from "./interaction-publication";
import { interactionProfileDetail, interactionRecordDetail } from "./interaction-records";
import { presentInteraction, presentInteractions } from "./present";
import { and } from "drizzle-orm";
import { z } from "zod";

const manualInteraction = interactionFields
  .extend({
    occurredAt: z.coerce.date(),
    endedAt: z.coerce.date().nullable().optional(),
  })
  .refine(
    (value) => !value.endedAt || value.endedAt >= value.occurredAt,
    "The end must not precede the start.",
  );

export function contextContactInteractionRepository(context: RepositoryContext) {
  const interactions = contactInteractionRepository(context);
  return {
    ...interactions,
    ...contextInteractionActions(context),
    workspaceActivity: (input: InteractionPeriod) =>
      interactions.workspaceActivity(input, interactionCalendarFilter(context, input)),
    workspaceDirectory: (input: Parameters<typeof interactionDirectoryPage>[1]) =>
      interactionDirectoryPage(context, input),
    workspaceRecord: (id: string) => interactionRecordDetail(context, id),
    workspaceProfile: (id: string, type: InteractionProfileType) =>
      interactionProfileDetail(context, id, type),
    async workspaceTimeline(input: InteractionTimeline) {
      let condition;
      if (input.contactEntityId)
        await context.requireAccess(input.contactEntityId, "view", { type: "contact" });
      if (input.companyEntityId) {
        await context.requireAccess(input.companyEntityId, "view", { type: "company" });
        condition = companyInteractionScope(
          context,
          input.companyEntityId,
          input.scope === "linked",
        );
      }
      const page = await interactions.workspaceTimeline(
        input,
        and(condition, interactionCalendarFilter(context, input)),
      );
      return { ...page, items: await presentInteractions(context, page.items) };
    },
    publishInteraction: (input: Parameters<typeof publishInteraction>[1]) =>
      publishInteraction(context, input),
    listInteractions: async (
      id: string,
      options?: Parameters<typeof interactions.listForContact>[1],
    ) => presentInteractions(context, await interactions.listForContact(id, options)),
    /** Records a manual interaction with one or more contacts. */
    async createInteraction(input: z.input<typeof manualInteraction>) {
      const value = parseInput(manualInteraction, input);
      return context.transaction(async (ctx) =>
        presentInteraction(
          ctx,
          await createInteraction(ctx, {
            participants: value.participants.map((contactEntityId) => ({ contactEntityId })),
            kind: value.kind,
            occurredAt: value.occurredAt,
            endedAt: value.endedAt ?? null,
            summary: value.summary,
            source: { origin: "manual" },
          }),
        ),
      );
    },
  };
}
