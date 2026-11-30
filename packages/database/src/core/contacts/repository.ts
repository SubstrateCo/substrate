import { AccessDeniedError } from "../../errors";
import { entities } from "../entities/schema";
import {
  RepositoryContext,
  entityCursor,
  pageSize,
  type AuthorizedAccess,
} from "../repository-context";
import { contactDetailsRepository } from "./details.repository";
import { contactProfileInput, parseInput, type ContactInput } from "./inputs";
import { readContactProfile } from "./profile";
import { contactHeader, contactHeaderOn, contactRecord } from "./record";
import { contacts } from "./schema";
import { and, asc, eq, gt, or, sql } from "drizzle-orm";

export function contactRepository(context: RepositoryContext, checked?: AuthorizedAccess<"edit">) {
  const { db, scope } = context;
  async function write(entityId: string, input: Partial<ContactInput>, changedOnly = false) {
    const { displayName, ...value } = parseInput(contactProfileInput.partial(), input);
    return db.transaction(async (tx) => {
      const ctx = new RepositoryContext(tx, scope);
      if (checked?.entity.entityId !== entityId)
        await ctx.requireAccess(entityId, "edit", { type: "contact" });
      await readContactProfile(ctx, entityId);
      // SAFETY: parsing strips unknown keys; every own key is a column of contacts.
      const fields = (Object.keys(value) as (keyof typeof value)[]).filter(
        (key) => value[key] !== undefined,
      );
      // The guards run in the update, so a concurrent identical write changes nothing.
      const profile = fields.length
        ? await tx
            .update(contacts)
            .set(value)
            .where(
              and(
                eq(contacts.organizationId, scope.organizationId),
                eq(contacts.entityId, entityId),
                changedOnly
                  ? or(...fields.map((key) => sql`${contacts[key]} IS DISTINCT FROM ${value[key]}`))
                  : undefined,
              ),
            )
            .returning({ entityId: contacts.entityId })
        : [];
      const header =
        displayName === undefined
          ? []
          : await tx
              .update(entities)
              .set({ title: displayName })
              .where(
                and(
                  eq(entities.organizationId, scope.organizationId),
                  eq(entities.entityId, entityId),
                  changedOnly ? sql`${entities.title} IS DISTINCT FROM ${displayName}` : undefined,
                ),
              )
              .returning({ entityId: entities.entityId });
      if (changedOnly && !profile.length && !header.length) return undefined;
      await ctx.touch(entityId);
      return readContactProfile(ctx, entityId);
    });
  }
  return {
    ...contactDetailsRepository(context, checked),
    async create(input: ContactInput) {
      const value = parseInput(contactProfileInput, input);
      return db.transaction(async (tx) => {
        const { displayName, ...profile } = value;
        const entity = await new RepositoryContext(tx, scope).createEntity("contact", {
          title: displayName,
        });
        const [contact] = await tx
          .insert(contacts)
          .values({
            entityId: entity.entityId,
            organizationId: scope.organizationId,
            ...profile,
          })
          .returning();
        return { ...contact!, displayName: entity.title, archivedAt: entity.archivedAt };
      });
    },

    get(entityId: string) {
      return readContactProfile(context, entityId);
    },

    async list(options: { limit?: number; afterEntityId?: string } = {}) {
      const afterEntityId = entityCursor(options.afterEntityId);
      return db
        .select(contactRecord)
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn)
        .where(
          and(
            eq(contacts.organizationId, scope.organizationId),
            context.readable(contacts.entityId, "view", "contact"),
            afterEntityId ? gt(contacts.entityId, afterEntityId) : undefined,
          ),
        )
        .orderBy(asc(contacts.entityId))
        .limit(pageSize(options.limit));
    },

    async update(entityId: string, input: Partial<ContactInput>) {
      const contact = await write(entityId, input);
      if (!contact) throw new AccessDeniedError();
      return contact;
    },

    async updateChanged(entityId: string, input: Partial<ContactInput>) {
      return (await write(entityId, input, true)) ?? null;
    },
  };
}
