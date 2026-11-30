import {
  interactionKinds,
  interactionParticipants,
  type InteractionProfileType,
} from "@substrate/contracts/context/interactions";

import { parseInput } from "../../../core/contacts/inputs";
import { interactionWorkspaceRepository } from "../../../core/contacts/interactions/interaction-workspace.repository";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { interactionScope } from "../../crm/activity/timeline";
import { createInteraction } from "./create-interaction";
import { contextInteractionActions } from "./interaction-actions";
import { interactionCalendarFilter } from "./interaction-calendar-filter";
import { interactionDirectoryPage } from "./interaction-directory";
import { publishInteraction } from "./interaction-publication";
import { interactionProfileDetail, interactionRecordDetail } from "./interaction-records";
import { presentInteraction, presentInteractions } from "./present";
import { and } from "drizzle-orm";
import { z } from "zod";

const manualInteraction = z
  .object({
    participants: interactionParticipants,
    kind: z.enum(interactionKinds),
    occurredAt: z.coerce.date(),
    endedAt: z.coerce.date().nullable().optional(),
    summary: z.string().trim().min(1).max(10000),
  })
  .refine(
    (value) => !value.endedAt || value.endedAt >= value.occurredAt,
    "The end must not precede the start.",
  );

export function contextContactInteractionRepository(context: RepositoryContext) {
  return {
    ...contactInteractionRepository(context),
    ...contextInteractionActions(context),
    workspaceActivity: (
      input: Parameters<ReturnType<typeof interactionWorkspaceRepository>["workspaceActivity"]>[0],
    ) =>
      interactionWorkspaceRepository(context).workspaceActivity(
        input,
        interactionCalendarFilter(context, input),
      ),
    workspaceDirectory: (input: Parameters<typeof interactionDirectoryPage>[1]) =>
      interactionDirectoryPage(context, input),
    workspaceRecord: (id: string) => interactionRecordDetail(context, id),
    workspaceProfile: (id: string, type: InteractionProfileType) =>
      interactionProfileDetail(context, id, type),
    async workspaceTimeline(
      input: Parameters<ReturnType<typeof interactionWorkspaceRepository>["workspaceTimeline"]>[0],
    ) {
      let condition;
      if (input.contactEntityId)
        await context.requireAccess(input.contactEntityId, "view", { type: "contact" });
      if (input.companyEntityId) {
        await context.requireAccess(input.companyEntityId, "view", { type: "company" });
        condition = interactionScope(
          context,
          "company",
          input.companyEntityId,
          input.scope === "linked",
        );
      }
      const page = await interactionWorkspaceRepository(context).workspaceTimeline(
        input,
        and(condition, interactionCalendarFilter(context, input)),
      );
      return { ...page, items: await presentInteractions(context, page.items) };
    },
    publishInteraction: (input: Parameters<typeof publishInteraction>[1]) =>
      publishInteraction(context, input),
    listInteractions: async (
      id: string,
      options?: Parameters<ReturnType<typeof contactInteractionRepository>["listForContact"]>[1],
    ) =>
      presentInteractions(
        context,
        await contactInteractionRepository(context).listForContact(id, options),
      ),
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
