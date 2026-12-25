import type { ContactWrite } from "@substrate/contracts/contacts/input";
import { recordHint } from "@substrate/contracts/realtime";

import { contactDetailRows, readContactProfile } from "../../core/contacts/details/profile";
import { contactRepository } from "../../core/contacts/repository";
import type { RepositoryContext } from "../../core/repository-context";
import { recordActivity } from "../activity/activity";

type Action = `${"add" | "update" | "remove"}${"Identifier" | "Address" | "Url"}`;
type Input = Extract<ContactWrite, { action: Action }>;
function detailOf(action: Action, rows: ReturnType<typeof contactDetailRows>) {
  if (action.endsWith("Identifier"))
    return { field: "identifier", read: rows.identifiers } as const;
  if (action.endsWith("Address")) return { field: "address", read: rows.addresses } as const;
  return { field: "url", read: rows.urls } as const;
}
export function mutateContactDetail(context: RepositoryContext, input: Input) {
  return context.transaction(async (ctx) => {
    const checked = await ctx.authorize(input.contactEntityId, "edit", { type: "contact" });
    const repo = contactRepository(ctx, checked);
    await readContactProfile(ctx, input.contactEntityId);
    const { field, read } = detailOf(input.action, contactDetailRows(ctx, input.contactEntityId));
    async function contentKey() {
      const rows = await read();
      return JSON.stringify(
        rows.map((row) => ({ ...row, createdAt: undefined, updatedAt: undefined })),
      );
    }
    const before = await contentKey();
    async function write() {
      switch (input.action) {
        case "addIdentifier":
          return repo.addIdentifier(input.contactEntityId, input);
        case "updateIdentifier":
          return repo.updateIdentifier(input.contactEntityId, input.id, input);
        case "addAddress":
          return repo.addAddress(input.contactEntityId, input);
        case "updateAddress":
          return repo.updateAddress(input.contactEntityId, input.id, input);
        case "addUrl":
          return repo.addUrl(input.contactEntityId, input);
        case "updateUrl":
          return repo.updateUrl(input.contactEntityId, input.id, input);
        case "removeIdentifier":
        case "removeAddress":
        case "removeUrl":
          await repo[input.action](input.contactEntityId, input.id);
          return { entityId: input.contactEntityId };
      }
    }
    const result = await write();
    const after = await contentKey();
    if (before !== after) {
      await recordActivity(ctx, {
        entityId: input.contactEntityId,
        action: "updated",
        changedFields: [field],
      });
      ctx.effects.hint(
        recordHint(
          ctx.scope.organizationId,
          { entityId: input.contactEntityId, entityType: "contact" },
          ["detail", "activity"],
        ),
      );
    }
    return result;
  });
}
