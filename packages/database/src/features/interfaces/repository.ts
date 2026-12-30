import { recordDenial } from "@substrate/contracts/access/capabilities";
import type { PermissionLevel } from "@substrate/contracts/access/levels";
import {
  type CreateInterface,
  type InterfaceDefinition,
  type InterfaceDetail,
  type InterfaceSummary,
  type UpdateInterface,
} from "@substrate/contracts/interfaces";

import { requireOpenAccess, setArchived } from "../../core/entities/archive";
import { headerAlias, headerOn } from "../../core/entities/header";
import { objectChanges } from "../../core/objects/events";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { AuthorizedAccess, RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { containsText } from "../../core/search/matching";
import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { recordSource } from "../context/source";
import { deleteOwnedContainer } from "../resources/deleted-records";
import { changeRecordAccess } from "../resources/sharing";
import { tableForAccess } from "../tables/repository";
import { interfaceObject } from "./object";
import { interfaceVersions, interfaces } from "./schema";
import { and, eq, or, sql } from "drizzle-orm";

const header = headerAlias("interface_header");
const current = and(
  eq(interfaceVersions.organizationId, interfaces.organizationId),
  eq(interfaceVersions.interfaceEntityId, interfaces.entityId),
  eq(interfaceVersions.version, interfaces.currentVersion),
);
const summary = {
  interfaceId: interfaces.entityId,
  name: header.title,
  description: interfaces.description,
  version: interfaces.currentVersion,
};

export type InterfaceSharePreview = {
  ready: boolean;
  missing: { tableId: string | null; name: string | null; optional: boolean; canGrant: boolean }[];
};
type ShareInterface = {
  requestId: string;
  interfaceId: string;
  actorEntityId: string;
  level: PermissionLevel | null;
};

/** Publish only dependencies the author can open, with live, declared columns. */
export async function requireSources(
  ctx: RepositoryContext,
  definition: InterfaceDefinition,
  audience?: "workspace",
) {
  for (const source of definition.sources) {
    if (audience && source.optional) continue;
    const access = await ctx.requireAccess(source.tableId, "view", { type: "table" });
    if (audience && !access.entity.workspaceLevel)
      throw new ValidationError(
        "Share required source tables with the workspace before sharing this interface.",
      );
    requireOpenAccess(access);
    const table = await tableForAccess(ctx, access);
    if (
      source.columns.some(
        (id) => !table.columns.some((column) => column.id === id && !column.retired),
      )
    )
      throw new ValidationError("Interface sources must name existing, active table columns.");
  }
}

function interfaceOperations(ctx: RepositoryContext) {
  const { db, scope } = ctx;
  const where = (id: string) =>
    and(eq(interfaces.organizationId, scope.organizationId), eq(interfaces.entityId, id));

  function summaries(query?: string, after?: { name: string; id: string }) {
    return db
      .select(summary)
      .from(interfaces)
      .innerJoin(header, headerOn(header, interfaces))
      .where(
        and(
          eq(interfaces.organizationId, scope.organizationId),
          readableJoinedEntity(scope, header, header, "view", ["interface"]),
          query
            ? or(containsText(header.title, query), containsText(interfaces.description, query))
            : undefined,
          after
            ? sql`(${header.title}, ${interfaces.entityId}) > (${after.name}, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(header.title, interfaces.entityId);
  }

  async function list(): Promise<InterfaceSummary[]> {
    return summaries();
  }

  async function listPage(input: {
    query?: string;
    after?: { name: string; id: string };
    limit: number;
  }): Promise<InterfaceSummary[]> {
    return summaries(input.query, input.after).limit(input.limit + 1);
  }

  async function readDetail(interfaceId: string) {
    const [row] = await db
      .select({ ...summary, definition: interfaceVersions.definition })
      .from(interfaces)
      .innerJoin(header, headerOn(header, interfaces))
      .innerJoin(interfaceVersions, current)
      .where(where(interfaceId));
    if (!row) throw new AccessDeniedError();
    return row;
  }

  async function forViewer(interfaceId: string) {
    const access = await ctx.requireAccess(interfaceId, "view", { type: "interface" });
    const row = await readDetail(interfaceId);
    const canShare = !recordDenial("interface", "share", {
      level: access.level,
      inherited: access.entity.accessEntityId !== interfaceId,
      archived: !!access.entity.archivedAt,
    });
    return { detail: row, canShare };
  }

  async function get(interfaceId: string): Promise<InterfaceDetail> {
    return (await forViewer(interfaceId)).detail;
  }

  async function create(input: CreateInterface): Promise<InterfaceDetail> {
    return ctx.transaction(async (tx) => {
      const repo = interfaceRepository(tx);
      await tx.requireActiveActor();
      const previous = await previousRequest(
        tx,
        "create_interface",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      await requireSources(tx, input.definition);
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
      await recordActivity(
        tx,
        { entityId: entity.entityId, action: "created", requestId: input.requestId },
        entity,
      );
      if (input.sourceMessageId)
        await recordSource(
          tx,
          { messageId: input.sourceMessageId },
          {
            entityId: entity.entityId,
            entityType: "interface",
            accessEntityId: entity.entityId,
          },
        );
      await recordRequest(tx, "create_interface", input.requestId, entity.entityId);
      return {
        interfaceId: entity.entityId,
        name: input.name,
        description: input.description,
        definition: input.definition,
        version: 1,
      };
    });
  }

  async function update(input: UpdateInterface): Promise<InterfaceDetail> {
    return ctx.transaction(async (tx) => {
      const repo = interfaceOperations(tx);
      const access = await tx.authorize(input.interfaceId, "editStructure", { type: "interface" });
      const previous = await previousRequest(
        tx,
        "update_interface",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return repo.get(previous);
      await tx.claimRoot(access);
      const before = await repo.readDetail(input.interfaceId);
      const definition = input.definition ?? before.definition;
      await requireSources(tx, definition);
      const version = input.expectedVersion + 1;
      const [claimed] = await tx.db
        .update(interfaces)
        .set({
          currentVersion: version,
          description: input.description ?? before.description,
        })
        .where(and(where(input.interfaceId), eq(interfaces.currentVersion, input.expectedVersion)))
        .returning({ entityId: interfaces.entityId });
      if (!claimed)
        throw new ConflictError(
          "The interface changed. Reload its current version before updating.",
        );
      await tx.db.insert(interfaceVersions).values({
        organizationId: scope.organizationId,
        interfaceEntityId: input.interfaceId,
        version,
        definition,
        actorEntityId: scope.actorEntityId,
      });
      await tx.updateHeader(input.interfaceId, { title: input.name ?? before.name });
      await recordActivity(
        tx,
        {
          entityId: input.interfaceId,
          action: "updated",
          requestId: input.requestId,
          objectChanges: objectChanges(
            interfaceObject(scope.organizationId),
            { version: before.version },
            { version },
          ),
          changedFields: [
            ...(input.name !== undefined && input.name !== before.name ? ["name" as const] : []),
            ...(input.description !== undefined && input.description !== before.description
              ? ["description" as const]
              : []),
            ...(input.definition !== undefined ? ["definition" as const] : []),
          ],
        },
        access,
      );
      await recordRequest(tx, "update_interface", input.requestId, input.interfaceId);
      return {
        interfaceId: input.interfaceId,
        name: input.name ?? before.name,
        description: input.description ?? before.description,
        definition,
        version,
      };
    });
  }

  async function previewShare(
    interfaceId: string,
    actorEntityId: string,
  ): Promise<InterfaceSharePreview> {
    const access = await ctx.requireAccess(interfaceId, "owner", { type: "interface" });
    return previewShareForAccess(access, actorEntityId);
  }

  async function previewShareForAccess(
    access: AuthorizedAccess<"owner">,
    actorEntityId: string,
  ): Promise<InterfaceSharePreview> {
    const recipient = await ctx.requireActiveActor(actorEntityId);
    if (recipient.type !== "human") throw new AccessDeniedError();
    const { definition } = await readDetail(access.entity.entityId);
    const missing: InterfaceSharePreview["missing"] = [];
    const sources = new Map<string, { optional: boolean; columns: Set<string> }>();
    for (const source of definition.sources) {
      const prior = sources.get(source.tableId);
      sources.set(source.tableId, {
        optional: source.optional && (prior?.optional ?? true),
        columns: new Set([...(prior?.columns ?? []), ...source.columns]),
      });
    }
    for (const [tableId, source] of sources) {
      try {
        const sourceAccess = await ctx.requireAccess(tableId, "view", { type: "table" });
        const table = await tableForAccess(ctx, sourceAccess);
        const columnsExist = [...source.columns].every((id) =>
          table.columns.some((column) => column.id === id && !column.retired),
        );
        if (columnsExist && (await ctx.actorCanAccess(actorEntityId, tableId, "view"))) continue;
        missing.push({
          tableId,
          name: table.name,
          optional: source.optional,
          canGrant:
            columnsExist &&
            !recordDenial("table", "share", {
              level: table.level,
              archived: table.archived,
              inherited: sourceAccess.container.entityId !== tableId,
            }),
        });
      } catch (error) {
        if (!(error instanceof AccessDeniedError || error instanceof AppDisabledError)) throw error;
        missing.push({ tableId: null, name: null, optional: source.optional, canGrant: false });
      }
    }
    return { ready: missing.every((source) => source.optional), missing };
  }

  async function share(input: ShareInterface) {
    return ctx.transaction(async (tx) => {
      const access = await tx.requireAccess(input.interfaceId, "owner", { type: "interface" });
      const previous = await previousRequest(
        tx,
        "interface_access",
        input.requestId,
        requestFingerprint(input),
      );
      if (previous) return { interfaceId: previous };
      if (
        input.level !== null &&
        !(await interfaceOperations(tx).previewShareForAccess(access, input.actorEntityId)).ready
      )
        throw new ValidationError(
          "Review and grant required source access before sharing this interface.",
        );
      await changeRecordAccess(tx, {
        type: "interface",
        entityId: input.interfaceId,
        actorEntityId: input.actorEntityId,
        level: input.level,
      });
      await recordRequest(tx, "interface_access", input.requestId, input.interfaceId);
      return { interfaceId: input.interfaceId };
    });
  }

  async function archive(interfaceId: string, archived: boolean) {
    return ctx.transaction(async (tx) => {
      const access = await tx.authorize(interfaceId, "archive", { type: "interface" });
      if (await setArchived(tx, access, archived))
        await recordActivity(
          tx,
          { entityId: interfaceId, action: archived ? "archived" : "restored" },
          access,
        );
      return { interfaceId, archived };
    });
  }

  async function remove(interfaceId: string) {
    return ctx.transaction(async (tx) => {
      await tx.authorize(interfaceId, "delete", { type: "interface" });
      await deleteOwnedContainer(tx, interfaceId);
      return { interfaceId };
    });
  }

  return {
    list,
    listPage,
    get,
    forViewer,
    create,
    update,
    previewShare,
    previewShareForAccess,
    readDetail,
    share,
    archive,
    delete: remove,
  };
}

export function interfaceRepository(ctx: RepositoryContext) {
  const { previewShareForAccess: _, readDetail: __, ...repository } = interfaceOperations(ctx);
  return repository;
}
