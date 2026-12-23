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

import { actorDisplayName } from "../../core/actors/display-name";
import { workspacePeople } from "../../core/actors/people";
import { actors } from "../../core/actors/schema";
import { requireAppsEnabled } from "../../core/apps/access";
import { headerOn } from "../../core/entities/header";
import { objectChanges } from "../../core/objects/events";
import { containerAccessGrants } from "../../core/permissions/repository";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { recordSource } from "../context/source";
import { deleteOwnedContainer } from "../resources/deleted-records";
import { changeResourceAccess } from "../sharing/access-changes";
import { interfaceHeader, interfaceObject } from "./object";
import { interfaceVersions, interfaces } from "./schema";
import { and, eq } from "drizzle-orm";

/** Refuses a definition that would not render, with every problem at once. */
export function requireValidInterface(definition: InterfaceDefinition) {
  const issues = interfaceIssues(definition);
  if (issues.length) throw new ValidationError(formatInterfaceIssues(issues));
}

/** Tells open viewers of the interface to reload it. */
function changed(ctx: RepositoryContext, interfaceId: string) {
  ctx.effects.hint({
    audience: realtimeKeys.entity(ctx.scope.organizationId, interfaceId),
    domain: "interfaces",
    entityId: interfaceId,
  });
}

const current = and(
  eq(interfaceVersions.organizationId, interfaces.organizationId),
  eq(interfaceVersions.interfaceEntityId, interfaces.entityId),
  eq(interfaceVersions.version, interfaces.currentVersion),
);

/** Profile fields only; the caller has checked access in this operation. */
async function interfaceProfile(ctx: RepositoryContext, interfaceId: string) {
  const { db, scope } = ctx;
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
  return row;
}

export function interfacesRepository(ctx: RepositoryContext) {
  const { db, scope } = ctx;

  async function get(interfaceId: string) {
    const access = await ctx.requireAccess(interfaceId, "view", { type: "interface" });
    const [row, members] = await Promise.all([
      interfaceProfile(ctx, interfaceId),
      containerAccessGrants(db, scope.organizationId, interfaceId),
    ]);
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
    return workspacePeople(db, scope).orderBy(actorDisplayName(), actors.entityId);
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
      const access = await tx.requireAccess(input.interfaceId, "edit", { type: "interface" });
      const previous = await previousRequest(
        tx,
        "update_interface",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      const before = await interfaceProfile(tx, input.interfaceId);
      const version = input.expectedVersion + 1;
      const description = input.description ?? before.description;
      const definition = input.definition ?? before.definition;
      const name = input.name ?? access.entity.title;
      const [claimed] = await tx.db
        .update(interfaces)
        .set({
          currentVersion: version,
          description,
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
          before.version === input.expectedVersion
            ? `The interface changed concurrently while updating from version ${input.expectedVersion}. Read it again and apply your change to the current definition.`
            : `The interface is at version ${before.version}, not ${input.expectedVersion}. Read it again and apply your change to the current definition.`,
        );
      const [published] = await tx.db
        .insert(interfaceVersions)
        .values({
          organizationId: scope.organizationId,
          interfaceEntityId: input.interfaceId,
          version,
          definition,
          actorEntityId: scope.actorEntityId,
        })
        .returning({ createdAt: interfaceVersions.createdAt });
      await tx.updateHeader(input.interfaceId, { title: name });
      const changedFields = [
        ...(input.name !== undefined && input.name !== access.entity.title
          ? (["name"] as const)
          : []),
        ...(input.description !== undefined && input.description !== before.description
          ? (["description"] as const)
          : []),
      ];
      await recordActivity(
        tx,
        {
          entityId: input.interfaceId,
          action: "updated",
          changedFields,
          objectOnly: !changedFields.length,
          objectChanges: objectChanges(
            interfaceObject(scope.organizationId),
            { version: before.version },
            { version },
          ),
        },
        access,
      );
      await recordRequest(tx, "update_interface", input.requestId, input.interfaceId);
      changed(tx, input.interfaceId);
      const members = await containerAccessGrants(tx.db, scope.organizationId, input.interfaceId);
      return {
        entityId: input.interfaceId,
        name,
        description,
        version,
        definition,
        updatedAt: published!.createdAt,
        level: access.level,
        members,
      };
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
      await changeResourceAccess(tx, access, {
        actorEntityId: input.actorEntityId,
        level: input.level ?? undefined,
      });
      await recordRequest(tx, "interface_access", input.requestId, input.interfaceId);
      changed(tx, input.interfaceId);
      return { interfaceId: input.interfaceId };
    });
  }

  /** Deletes the interface and its versions for good. Only an owner deletes it. */
  async function remove(interfaceId: string) {
    return ctx.transaction(async (tx) => {
      await tx.requireStructuralAccess(interfaceId, "owner", { type: "interface" });
      await deleteOwnedContainer(tx, interfaceId);
      return { interfaceId };
    });
  }

  return { get, list, people, requireVersion, create, update, share, delete: remove };
}
