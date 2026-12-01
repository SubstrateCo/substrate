import {
  createInterface,
  shareInterface,
  updateInterface,
  type CreateInterface,
  type InterfaceDefinition,
  type ShareInterface,
  type UpdateInterface,
} from "@substrate/contracts/interfaces/definition";
import { formatInterfaceIssues, interfaceIssues } from "@substrate/contracts/interfaces/validate";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { activeActorCondition, visibleActorCondition } from "../../core/actors/access";
import { actorDisplayName } from "../../core/actors/display-name";
import { actors } from "../../core/actors/schema";
import { requireAppsEnabled } from "../../core/apps/access";
import { user } from "../../core/authentication/schema";
import { headerAlias, headerOn } from "../../core/entities/header";
import { entities } from "../../core/entities/schema";
import { changePermission } from "../../core/permissions/repository";
import { entityGrants } from "../../core/permissions/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { recordSource } from "../context/source";
import { interfaceVersions, interfaces } from "./schema";
import { and, eq, isNull } from "drizzle-orm";

/** Refuses a definition that would not render, with every problem at once. */
function requireValidInterface(definition: InterfaceDefinition) {
  const issues = interfaceIssues(definition);
  if (issues.length) throw new ValidationError(formatInterfaceIssues(issues));
}

/** Tells open viewers of the interface to reload it. */
function changed(ctx: RepositoryContext, interfaceId: string) {
  ctx.effects.hint({
    audience: realtimeKeys.entity(ctx.scope.organizationId, interfaceId),
    domain: "interfaces",
  });
}

const interfaceHeader = headerAlias("interface_header");

const current = and(
  eq(interfaceVersions.organizationId, interfaces.organizationId),
  eq(interfaceVersions.interfaceEntityId, interfaces.entityId),
  eq(interfaceVersions.version, interfaces.currentVersion),
);

export function interfacesRepository(ctx: RepositoryContext) {
  const { db, scope } = ctx;

  async function get(interfaceId: string) {
    const access = await ctx.requireAccess(interfaceId, "view", { type: "interface" });
    const [row] = await db
      .select({
        entityId: interfaces.entityId,
        description: interfaces.description,
        version: interfaces.currentVersion,
        definition: interfaceVersions.definition,
        updatedAt: interfaceVersions.createdAt,
      })
      .from(interfaces)
      .innerJoin(interfaceVersions, current)
      .where(
        and(
          eq(interfaces.organizationId, scope.organizationId),
          eq(interfaces.entityId, interfaceId),
        ),
      );
    if (!row) throw new AccessDeniedError();
    const members = await db
      .select({ actorEntityId: entityGrants.actorEntityId, level: entityGrants.level })
      .from(entityGrants)
      .where(
        and(
          eq(entityGrants.organizationId, scope.organizationId),
          eq(entityGrants.entityId, interfaceId),
        ),
      );
    return { ...row, name: access.entity.title, level: access.level, members };
  }

  async function list() {
    await requireAppsEnabled(ctx, ["interfaces"]);
    return db
      .select({
        entityId: interfaces.entityId,
        name: interfaceHeader.title,
        description: interfaces.description,
        version: interfaces.currentVersion,
        updatedAt: interfaceVersions.createdAt,
      })
      .from(interfaces)
      .innerJoin(interfaceHeader, headerOn(interfaceHeader, interfaces))
      .innerJoin(interfaceVersions, current)
      .where(
        and(
          eq(interfaces.organizationId, scope.organizationId),
          ctx.readable(interfaces.entityId, "view", "interface"),
        ),
      )
      .orderBy(interfaceHeader.title, interfaces.entityId);
  }

  /** People an owner can share the interface with. Agents use their owner's access. */
  async function people(interfaceId: string) {
    await ctx.requireAccess(interfaceId, "view", { type: "interface" });
    return db
      .select({
        entityId: actors.entityId,
        name: actorDisplayName(),
        email: user.email,
        image: user.image,
      })
      .from(actors)
      .innerJoin(user, eq(user.id, actors.userId))
      .innerJoin(
        entities,
        and(
          eq(entities.organizationId, actors.organizationId),
          eq(entities.entityId, actors.entityId),
        ),
      )
      .where(
        and(
          eq(actors.organizationId, scope.organizationId),
          eq(actors.type, "human"),
          activeActorCondition(),
          visibleActorCondition(scope),
          isNull(entities.deletedAt),
        ),
      )
      .orderBy(actorDisplayName(), actors.entityId);
  }

  /** Whether the version exists, for calls made by a viewer that still runs an older version. */
  async function requireVersion(interfaceId: string, version: number) {
    await ctx.requireAccess(interfaceId, "view", { type: "interface" });
    const [row] = await db
      .select({ version: interfaceVersions.version })
      .from(interfaceVersions)
      .where(
        and(
          eq(interfaceVersions.organizationId, scope.organizationId),
          eq(interfaceVersions.interfaceEntityId, interfaceId),
          eq(interfaceVersions.version, version),
        ),
      );
    if (!row) throw new ValidationError("This interface version does not exist. Reload it.");
  }

  async function create(raw: CreateInterface) {
    const input = createInterface.parse(raw);
    requireValidInterface(input.definition);
    return ctx.transaction(async (tx) => {
      const repo = interfacesRepository(tx);
      await requireAppsEnabled(tx, ["interfaces"]);
      await tx.requireActiveActor();
      const previous = await previousRequest(
        tx,
        "create_interface",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const entity = await tx.createEntity("interface", { title: input.name });
      await tx.db.insert(interfaces).values({
        organizationId: scope.organizationId,
        entityId: entity.entityId,
        description: input.description,
      });
      await tx.db.insert(interfaceVersions).values({
        organizationId: scope.organizationId,
        interfaceEntityId: entity.entityId,
        version: 1,
        definition: input.definition,
        actorEntityId: scope.actorEntityId,
      });
      await recordActivity(tx, { entityId: entity.entityId, action: "created" }, entity);
      if (input.sourceMessageId)
        await recordSource(
          tx,
          { messageId: input.sourceMessageId },
          { entityId: entity.entityId, entityType: "interface", accessEntityId: entity.entityId },
        );
      await recordRequest(tx, "create_interface", input.requestId, entity.entityId);
      changed(tx, entity.entityId);
      return repo.get(entity.entityId);
    });
  }

  async function update(raw: UpdateInterface) {
    const input = updateInterface.parse(raw);
    if (input.definition) requireValidInterface(input.definition);
    return ctx.transaction(async (tx) => {
      const repo = interfacesRepository(tx);
      await tx.requireAccess(input.interfaceId, "edit", { type: "interface" });
      const previous = await previousRequest(
        tx,
        "update_interface",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const before = await repo.get(input.interfaceId);
      const version = input.expectedVersion + 1;
      const [claimed] = await tx.db
        .update(interfaces)
        .set({
          currentVersion: version,
          description: input.description ?? before.description,
        })
        .where(
          and(
            eq(interfaces.organizationId, scope.organizationId),
            eq(interfaces.entityId, input.interfaceId),
            eq(interfaces.currentVersion, input.expectedVersion),
          ),
        )
        .returning({ entityId: interfaces.entityId });
      if (!claimed)
        throw new ConflictError(
          `The interface is at version ${before.version}, not ${input.expectedVersion}. Read it again and apply your change to the current definition.`,
        );
      await tx.db.insert(interfaceVersions).values({
        organizationId: scope.organizationId,
        interfaceEntityId: input.interfaceId,
        version,
        definition: input.definition ?? before.definition,
        actorEntityId: scope.actorEntityId,
      });
      await tx.updateHeader(input.interfaceId, { title: input.name ?? before.name });
      await recordRequest(tx, "update_interface", input.requestId, input.interfaceId);
      changed(tx, input.interfaceId);
      return repo.get(input.interfaceId);
    });
  }

  async function share(raw: ShareInterface) {
    const input = shareInterface.parse(raw);
    return ctx.transaction(async (tx) => {
      const access = await tx.requireStructuralAccess(input.interfaceId, "owner", {
        type: "interface",
      });
      const previous = await previousRequest(
        tx,
        "interface_access",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return { interfaceId: previous };
      await changePermission(tx, access, {
        actorEntityId: input.actorEntityId,
        level: input.level ?? undefined,
      });
      await recordRequest(tx, "interface_access", input.requestId, input.interfaceId);
      changed(tx, input.interfaceId);
      return { interfaceId: input.interfaceId };
    });
  }

  return { get, list, people, requireVersion, create, update, share };
}
