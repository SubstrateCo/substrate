import { recordHint } from "@substrate/contracts/realtime";

import { AccessDeniedError, ConflictError } from "../../errors";
import { requireUnarchived } from "../entities/archive";
import { entities } from "../entities/schema";
import { normalizeObjectPatch } from "../objects";
import { fieldActive, requireActiveFields } from "../objects/availability";
import {
  RepositoryContext,
  entityCursor,
  pageSize,
  type AuthorizedAccess,
} from "../repository-context";
import { contactDetailsRepository } from "./details/details.repository";
import { readContactProfile } from "./details/profile";
import { contactProfileInput, parseInput, type ContactInput } from "./inputs";
import { contactObject, contactProjections } from "./objects";
import { contactHeader, contactHeaderOn } from "./record";
import { workspaceContacts } from "./workspace";
import { and, asc, eq, getTableColumns, gt, or, sql } from "drizzle-orm";

export function contactRepository(context: RepositoryContext, checked?: AuthorizedAccess<"edit">) {
  const { db, scope } = context;
  const { contacts } = workspaceContacts(scope.organizationId);
  const definition = contactObject(scope.organizationId);
  const projection = contactProjections(scope.organizationId);
  async function write(
    entityId: string,
    input: Partial<ContactInput>,
    changedOnly = false,
    previous?: Awaited<ReturnType<typeof readContactProfile>>,
  ) {
    const { displayName, ...value } = normalizeObjectPatch(
      definition,
      parseInput(contactProfileInput.partial(), input),
    );
    const run = async (ctx: RepositoryContext) => {
      const tx = ctx.db;
      if (checked?.entity.entityId !== entityId)
        await ctx.requireAccess(entityId, "edit", { type: "contact" });
      const before =
        checked?.entity.entityId === entityId && previous
          ? previous
          : await readContactProfile(ctx, entityId);
      requireUnarchived(before);
      // SAFETY: parsing strips unknown keys; every own key is a column of contacts.
      const fields = (Object.keys(value) as (keyof typeof value)[]).filter(
        (key) => value[key] !== undefined,
      );
      const profile = fields.length
        ? await tx
            .update(contacts)
            .set(value)
            .where(
              and(
                eq(contacts.organizationId, scope.organizationId),
                eq(contacts.entityId, entityId),
                value.notes !== undefined
                  ? fieldActive(scope.organizationId, "contact", "notes")
                  : undefined,
                changedOnly
                  ? or(...fields.map((key) => sql`${contacts[key]} IS DISTINCT FROM ${value[key]}`))
                  : undefined,
              ),
            )
            .returning({ entityId: contacts.entityId })
        : [];
      // Distinguish a guarded write that skipped retired notes from an unchanged profile.
      if (!profile.length) await requireActiveFields(ctx, "contact", { notes: value.notes });
      const header =
        displayName === undefined
          ? []
          : await tx
              .update(entities)
              .set({ title: displayName, updatedAt: new Date() })
              .where(
                and(
                  eq(entities.organizationId, scope.organizationId),
                  eq(entities.entityId, entityId),
                  changedOnly ? sql`${entities.title} IS DISTINCT FROM ${displayName}` : undefined,
                ),
              )
              .returning({
                displayName: entities.title,
                archivedAt: entities.archivedAt,
                entityId: entities.entityId,
                entityType: entities.entityType,
                accessEntityId: entities.accessEntityId,
              });
      if (changedOnly && !profile.length && !header.length) return undefined;
      if (!header.length) await ctx.touch(entityId);
      else ctx.effects.hint(recordHint(scope.organizationId, header[0]!, ["detail"]));
      return {
        ...before,
        ...value,
        displayName: header[0]?.displayName ?? before.displayName,
        archivedAt: header[0]?.archivedAt ?? before.archivedAt,
      };
    };
    // The application already owns the transaction, access check, and profile read.
    if (checked?.entity.entityId === entityId && previous) return run(context);
    return db.transaction((tx) => run(new RepositoryContext(tx, scope)));
  }
  return {
    ...contactDetailsRepository(context, checked),
    async create(input: ContactInput) {
      const parsed = parseInput(contactProfileInput, input);
      const value = { ...parsed, ...normalizeObjectPatch(definition, parsed) };
      // The caller's transaction, when there is one, so the create needs no savepoint.
      return context.transaction(async (ctx) => {
        const { displayName, ...profile } = value;
        const entity = await ctx.createEntity("contact", { title: displayName });
        const [inserted] = await ctx.db
          .insert(contacts)
          .values({
            entityId: entity.entityId,
            organizationId: scope.organizationId,
            ...profile,
          })
          .returning({
            ...getTableColumns(contacts),
            writable:
              profile.notes === undefined
                ? sql`true`
                : fieldActive(scope.organizationId, "contact", "notes"),
          });
        const { writable, ...contact } = inserted!;
        if (!writable) throw new ConflictError("Contact notes were retired. Reload the record.");
        return { ...contact, displayName: entity.title, archivedAt: entity.archivedAt };
      });
    },

    get(entityId: string) {
      return readContactProfile(context, entityId);
    },

    async list(options: { limit?: number; afterEntityId?: string } = {}) {
      const afterEntityId = entityCursor(options.afterEntityId);
      return db
        .select(projection.full)
        .from(contacts)
        .innerJoin(contactHeader, contactHeaderOn(contacts))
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

    async updateChanged(
      entityId: string,
      input: Partial<ContactInput>,
      previous?: Awaited<ReturnType<typeof readContactProfile>>,
    ) {
      return (await write(entityId, input, true, previous)) ?? null;
    },
  };
}
