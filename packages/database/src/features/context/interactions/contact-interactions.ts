import { realtimeKeys } from "@substrate/contracts/realtime";

import { archivedContactMessage, contactArchivedAt } from "../../../core/contacts/archive";
import { interactionWorkspaceRepository } from "../../../core/contacts/interactions/interaction-workspace.repository";
import { contactInteractionRepository } from "../../../core/contacts/interactions/interactions.repository";
import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { recordCrmActivity } from "../../crm/activity/activity";
import { presentInteraction, presentInteractions } from "../../crm/activity/actor-views";
import { interactionScope } from "../../crm/activity/timeline";
import { contextInteractionActions } from "./interaction-actions";
import { interactionCalendarFilter } from "./interaction-calendar-filter";
import { interactionDirectoryPage } from "./interaction-directory";
import { publishInteraction } from "./interaction-publication";
import { interactionProfileDetail, interactionRecordDetail } from "./interaction-records";
import { and } from "drizzle-orm";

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
    workspaceProfile: (id: string, type: "person" | "account") =>
      interactionProfileDetail(context, id, type),
    async workspaceTimeline(
      input: Parameters<ReturnType<typeof interactionWorkspaceRepository>["workspaceTimeline"]>[0],
    ) {
      let condition;
      if (input.contactEntityId)
        await context.requireAccess(input.contactEntityId, "edit", { type: "contact" });
      if (input.accountEntityId) {
        await context.requireAccess(input.accountEntityId, "view", { type: "account" });
        condition = interactionScope(
          context,
          "account",
          input.accountEntityId,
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
    createInteraction(
      input: Parameters<ReturnType<typeof contactInteractionRepository>["createManual"]>[0],
    ) {
      return context.transaction(async (ctx) => {
        const contact = await ctx.requireAccess(input.contactEntityId, "edit", { type: "contact" });
        if (await contactArchivedAt(ctx, input.contactEntityId))
          throw new ValidationError(archivedContactMessage);
        const interaction = await contactInteractionRepository(ctx).createManual(input, contact);
        await recordCrmActivity(ctx, {
          entityId: input.contactEntityId,
          action: "interaction_created",
          relatedEntityId: interaction.entityId,
        });
        ctx.effects.hint({
          audience: realtimeKeys.entity(ctx.scope.organizationId, input.contactEntityId),
          domain: "context",
        });
        return presentInteraction(ctx, interaction);
      });
    },
  };
}
