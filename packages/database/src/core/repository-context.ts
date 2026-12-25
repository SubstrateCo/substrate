import {
  recordActionLevels,
  recordDenial,
  type openRecordLevels,
  type RecordAction,
} from "@substrate/contracts/access/capabilities";
import { atLeast, permissionLevels } from "@substrate/contracts/access/levels";
import { requiredAppsForEntityType, type OptionalAppId } from "@substrate/contracts/apps";
import { newId } from "@substrate/contracts/ids";
import type { ManagedResourceType } from "@substrate/contracts/organizations/resources";
import { recordHint, type RecordAspect } from "@substrate/contracts/realtime";
import { recordTypes, type EntityType, type RecordType } from "@substrate/contracts/records";

import { AccessDeniedError, AppDisabledError, ConflictError, ValidationError } from "../errors";
import { activeActorCondition, permissionActorEntityId } from "./actors/access";
import { actors } from "./actors/schema";
import { requireAppsEnabled } from "./apps/access";
import { canDeleteInteraction } from "./contacts/access";
import { collectedEffects, effectExecutor, effectsFor, type RepositoryEffects } from "./effects";
import { requireOpenAccess } from "./entities/archive";
import { accessContainerOn } from "./entities/header";
import { rootEntityValues } from "./entities/identity";
import { entities } from "./entities/schema";
import type { DatabaseExecutor } from "./executor";
import { entityAppsEnabled } from "./permissions/app-visibility";
import { entityGrants } from "./permissions/schema";
import {
  activeScopeActorCondition,
  entityAccessLevel,
  inlineContainerAccessLevel,
  isMemberEdited,
  organizationAdminCondition,
  readableCondition,
} from "./permissions/visibility";
import type { WorkspaceScope } from "./session/identity";
import { and, eq, exists, inArray, is, isNull, sql, type SQLWrapper } from "drizzle-orm";
import { alias, PgTransaction } from "drizzle-orm/pg-core";

export interface ActorScope {
  organizationId: string;
  actorEntityId: string;
  /** Restrictions from the authenticated agent row, in addition to workspace settings. */
  disabledApps?: readonly OptionalAppId[];
  /** The agent turn whose tool call runs in this context. Records it creates name the turn. */
  turnId?: string;
  /**
   * The agent tool call that claimed its request ID in the request ledger. A domain write with
   * the same request ID records on that row instead of claiming a second one.
   */
  toolCall?: { tool: string; requestId: string };
}

/** The record header that every entity type stores on `entities`. */
export interface EntityHeader {
  title?: string;
  responsibleActorEntityId?: string | null;
}

export type PermissionLevel = (typeof permissionLevels)[number];

type AtLeast = {
  view: PermissionLevel;
  comment: "comment" | "edit" | "owner";
  edit: "edit" | "owner";
  owner: "owner";
};
declare const authorizedAt: unique symbol;
export type Authorized<T, Minimum extends PermissionLevel> = T & {
  readonly [authorizedAt]: AtLeast[Minimum];
};
interface EntityContainer {
  entityId: string;
  entityType: EntityType;
  archivedAt: Date | null;
}
export interface EntityAccess {
  entity: typeof entities.$inferSelect;
  container: EntityContainer;
  level: PermissionLevel;
}
export type AuthorizedAccess<Minimum extends PermissionLevel> = Authorized<EntityAccess, Minimum>;

export interface AccessOptions {
  type?: EntityType | readonly EntityType[];
}

interface ActionOptions extends AccessOptions {
  containerId?: string;
  archivedMessage?: string;
  structural?: boolean;
}

const activeActor = alias(actors, "active_actor");
const activeActorEntity = alias(entities, "active_actor_entity");

export class RepositoryContext {
  readonly scope: Readonly<ActorScope & Partial<Pick<WorkspaceScope, "userId" | "admin">>>;

  constructor(
    readonly db: DatabaseExecutor,
    scope: RepositoryContext["scope"],
    private readonly collector: RepositoryEffects | null = effectsFor(db),
  ) {
    this.db = collector === null ? db : effectExecutor(db, collector);
    this.scope = Object.freeze({
      ...scope,
      organizationId: scope.organizationId,
      actorEntityId: scope.actorEntityId,
    });
  }

  static forRead(db: DatabaseExecutor, scope: RepositoryContext["scope"]) {
    return new RepositoryContext(db, scope, null);
  }

  /** Session composition selects read scope or the current committed write's collector once. */
  static forExecutor(db: DatabaseExecutor, scope: RepositoryContext["scope"]) {
    return new RepositoryContext(db, scope, collectedEffects(db) ?? null);
  }

  /** The same context, for a tool call of one live agent turn. */
  forTurn(turnId: string, toolCall?: ActorScope["toolCall"]) {
    return new RepositoryContext(this.db, { ...this.scope, turnId, toolCall }, this.collector);
  }

  private headerValues(header: EntityHeader) {
    return {
      title: header.title ?? "",
      responsibleActorEntityId: header.responsibleActorEntityId ?? null,
      createdByActorEntityId: this.scope.actorEntityId,
      originTurnId: this.scope.turnId ?? null,
    };
  }

  get effects() {
    return this.writeEffects();
  }

  private writeEffects() {
    if (this.collector === null)
      throw new Error("A read context cannot perform repository writes.");
    return this.collector;
  }

  async transaction<T>(work: (context: RepositoryContext) => Promise<T>) {
    if (is(this.db, PgTransaction)) return work(this);
    return this.db.transaction((tx) =>
      work(new RepositoryContext(tx, this.scope, this.collector === null ? null : effectsFor(tx))),
    );
  }

  private activeActor(actorEntityId: string) {
    return {
      entityOn: and(
        eq(activeActorEntity.entityId, activeActor.entityId),
        eq(activeActorEntity.organizationId, activeActor.organizationId),
      ),
      where: and(
        eq(activeActor.organizationId, this.scope.organizationId),
        eq(activeActor.entityId, actorEntityId),
        activeActorCondition(activeActor),
        isNull(activeActorEntity.deletedAt),
      ),
    };
  }

  async requireActiveActor(actorEntityId = this.scope.actorEntityId) {
    const active = this.activeActor(actorEntityId);
    const [actor] = await this.db
      .select({
        entityId: activeActor.entityId,
        type: activeActor.type,
        userId: activeActor.userId,
      })
      .from(activeActor)
      .innerJoin(activeActorEntity, active.entityOn)
      .where(active.where);
    if (!actor) throw new AccessDeniedError();
    return actor;
  }

  async requireOrganizationAdmin({ human = false }: { human?: boolean } = {}) {
    if (!(await this.isOrganizationAdmin({ human }))) throw new AccessDeniedError();
  }

  activeHumanAdminCondition() {
    const active = this.activeActor(this.scope.actorEntityId);
    return exists(
      this.db
        .select({ id: activeActor.entityId })
        .from(activeActor)
        .innerJoin(activeActorEntity, active.entityOn)
        .where(
          and(active.where, eq(activeActor.type, "human"), organizationAdminCondition(this.scope)),
        ),
    );
  }

  async isOrganizationAdmin({ human = false }: { human?: boolean } = {}) {
    const active = this.activeActor(this.scope.actorEntityId);
    const [actor] = await this.db
      .select({
        type: activeActor.type,
        admin: sql<boolean>`${organizationAdminCondition(this.scope)}`,
      })
      .from(activeActor)
      .innerJoin(activeActorEntity, active.entityOn)
      .where(active.where);
    return !!actor?.admin && (!human || actor.type === "human");
  }

  private async accessRows<Minimum extends PermissionLevel>(
    entityIds: string[],
    minimum: Minimum,
    options: AccessOptions,
  ) {
    if (!permissionLevels.includes(minimum)) throw new AccessDeniedError();
    const ids = [...new Set(entityIds)];
    if (!ids.length) return [];
    const container = alias(entities, "access_container");
    const grant = alias(entityGrants, "access_grant");
    const rows = await this.db
      .select({
        entity: entities,
        container: {
          entityId: container.entityId,
          entityType: container.entityType,
          archivedAt: container.archivedAt,
        },
        level: inlineContainerAccessLevel(this.scope, container, grant.level),
        appsEnabled: sql<boolean>`${entityAppsEnabled(this.scope.organizationId, entities.entityType, this.scope.disabledApps)}`,
        accessVersion: container.accessVersion,
      })
      .from(entities)
      .innerJoin(container, accessContainerOn(container))
      .leftJoin(
        grant,
        and(
          eq(grant.organizationId, container.organizationId),
          eq(grant.entityId, container.entityId),
          eq(grant.actorEntityId, permissionActorEntityId(this.scope)),
        ),
      )
      .where(
        and(
          eq(entities.organizationId, this.scope.organizationId),
          ids.length === 1 ? eq(entities.entityId, ids[0]!) : inArray(entities.entityId, ids),
          isNull(entities.deletedAt),
          isNull(container.deletedAt),
          activeScopeActorCondition(this.scope),
        ),
      );
    const byId = new Map(rows.map((row) => [row.entity.entityId, row]));
    const types = options.type === undefined ? undefined : [options.type].flat();
    return ids.map((id) => {
      const access = byId.get(id);
      if (
        !access ||
        !atLeast(access.level, minimum) ||
        (types && !types.includes(access.entity.entityType))
      )
        throw new AccessDeniedError();
      const { entity, container, level, appsEnabled, accessVersion } = access;
      // SAFETY: The active actor and requested minimum were checked above.
      return {
        access: { entity, container, level } as AuthorizedAccess<Minimum>,
        appsEnabled,
        accessVersion,
      };
    });
  }

  private async authorizeAll<Minimum extends PermissionLevel>(
    entityIds: string[],
    minimum: Minimum,
    options: AccessOptions,
    mode: "read" | "structural",
  ) {
    if (mode === "structural") this.writeEffects();
    const accesses = await this.accessRows(entityIds, minimum, options);
    if (accesses.some((access) => !access.appsEnabled)) throw new AppDisabledError();
    if (mode === "structural") {
      await this.claimContainers(
        new Map(accesses.map((row) => [row.access.container.entityId, row.accessVersion])),
      );
    }
    return accesses.map((row) => row.access);
  }

  /** Authorize a record action using the stored type, container, grant and lifecycle state. */
  async authorize<Action extends RecordAction>(
    entityId: string,
    action: Action,
    options: ActionOptions = {},
  ) {
    const rows = await this.accessRows([entityId], recordActionLevels[action], options);
    const { access, appsEnabled, accessVersion } = rows[0]!;
    const { entity, container, level } = access;
    if (options.containerId !== undefined && container.entityId !== options.containerId)
      throw new AccessDeniedError();
    const inherited = entity.entityId !== container.entityId;
    const reason = recordDenial(entity.entityType, action, {
      level,
      archived: !!entity.archivedAt,
      containerArchived: inherited && !!container.archivedAt,
      inherited,
      canDeleteInteraction:
        action === "delete" &&
        entity.entityType === "contact_interaction" &&
        (await canDeleteInteraction(this, entityId)),
    });
    if (reason === "denied") throw new AccessDeniedError();
    if (!appsEnabled) throw new AppDisabledError();
    if (reason !== null) {
      if (reason === "archived" || reason === "containerArchived")
        requireOpenAccess(access, options.archivedMessage);
      if (reason === "archiveFirst") throw new ValidationError("Archive the project first.");
      if (reason === "inherited")
        throw new ValidationError("This record inherits its access. Share its parent instead.");
      throw new AccessDeniedError();
    }
    const structuralAction =
      action === "share" ||
      action === "delete" ||
      (action === "archive" && entity.entityType === "project");
    if (structuralAction || options.structural) {
      this.writeEffects();
      await this.claimContainers(new Map([[container.entityId, accessVersion]]));
    }
    return access;
  }

  async requireOpenRecord<Action extends keyof typeof openRecordLevels>(
    entityId: string,
    action: Action,
    options: AccessOptions & { archivedMessage?: string } = {},
  ) {
    return this.authorize(entityId, action, options);
  }

  async requireAccess<Minimum extends PermissionLevel>(
    entityId: string,
    minimum: Minimum,
    options: AccessOptions = {},
  ): Promise<AuthorizedAccess<Minimum>> {
    const [access] = await this.requireAccessAll([entityId], minimum, options);
    return access!;
  }

  async requireAccessAll<Minimum extends PermissionLevel>(
    entityIds: string[],
    minimum: Minimum,
    options: AccessOptions = {},
  ): Promise<AuthorizedAccess<Minimum>[]> {
    return this.authorizeAll(entityIds, minimum, options, "read");
  }

  async requireStructuralAccess<Minimum extends PermissionLevel>(
    entityId: string,
    minimum: Minimum,
    options: AccessOptions = {},
  ): Promise<AuthorizedAccess<Minimum>> {
    const [access] = await this.requireStructuralAccessAll([entityId], minimum, options);
    return access!;
  }

  async requireStructuralAccessAll<Minimum extends PermissionLevel>(
    entityIds: string[],
    minimum: Minimum,
    options: AccessOptions = {},
  ): Promise<AuthorizedAccess<Minimum>[]> {
    return this.authorizeAll(entityIds, minimum, options, "structural");
  }

  /**
   * Claims the container of a root record at the version that this transaction's access check
   * read, as requireStructuralAccess does, without reading the access again. A grant change since
   * that check makes the claim fail.
   */
  async claimRoot(access: AuthorizedAccess<PermissionLevel>) {
    this.writeEffects();
    if (access.entity.accessEntityId !== access.entity.entityId) throw new AccessDeniedError();
    await this.claimContainers(new Map([[access.entity.entityId, access.entity.accessVersion]]));
  }

  /** Cleanup authority is not a content grant and cannot be passed as AuthorizedAccess. */
  async requireResourceManagement(entityId: string, type: ManagedResourceType) {
    this.writeEffects();
    await this.requireOrganizationAdmin({ human: true });
    const [entity] = await this.db
      .select()
      .from(entities)
      .where(
        and(
          eq(entities.organizationId, this.scope.organizationId),
          eq(entities.entityId, entityId),
          eq(entities.accessEntityId, entityId),
          eq(entities.entityType, type),
          isNull(entities.deletedAt),
        ),
      );
    if (!entity) throw new AccessDeniedError();
    await this.claimContainers(new Map([[entity.entityId, entity.accessVersion]]));
    return entity;
  }

  private async claimContainers(versions: Map<string, number>) {
    for (const [containerId, version] of [...versions].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [claimed] = await this.db
        .update(entities)
        .set({ accessVersion: sql`${entities.accessVersion} + 1` })
        .where(
          and(
            eq(entities.organizationId, this.scope.organizationId),
            eq(entities.entityId, containerId),
            eq(entities.accessVersion, version),
          ),
        )
        .returning({ entityId: entities.entityId });
      if (!claimed) throw new ConflictError("This record changed. Try again.");
    }
  }

  async actorCanAccess(actorEntityId: string, entityId: string, minimum: PermissionLevel) {
    return (await this.actorsWithAccess([actorEntityId], entityId, minimum)).has(actorEntityId);
  }

  async actorsWithAccess(actorEntityIds: string[], entityId: string, minimum: PermissionLevel) {
    if (!actorEntityIds.length || !permissionLevels.includes(minimum)) return new Set<string>();
    const scope = { organizationId: this.scope.organizationId, actorEntityId: actors.entityId };
    const rows = await this.db
      .select({
        entityId: actors.entityId,
        level: sql<PermissionLevel | null>`${entityAccessLevel(scope, entityId)}`,
      })
      .from(actors)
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
          inArray(actors.entityId, [...new Set(actorEntityIds)]),
          activeActorCondition(),
          isNull(entities.deletedAt),
        ),
      );
    return new Set(rows.filter((row) => atLeast(row.level, minimum)).map((row) => row.entityId));
  }

  async createEntity(
    entityType: EntityType,
    header: EntityHeader & { workspaceLevel?: typeof entities.$inferSelect.workspaceLevel } = {},
  ) {
    this.writeEffects();
    await requireAppsEnabled(this, requiredAppsForEntityType(entityType));
    await this.requireActiveActor();
    const [entity] = await this.db
      .insert(entities)
      .values({
        ...rootEntityValues(this.scope.organizationId, entityType),
        workspaceLevel: header.workspaceLevel,
        ...this.headerValues(header),
      })
      .returning();
    if (isMemberEdited(entityType)) return entity!;
    await this.db.insert(entityGrants).values({
      organizationId: this.scope.organizationId,
      entityId: entity!.entityId,
      actorEntityId: permissionActorEntityId(this.scope),
      level: "owner",
    });
    return entity!;
  }

  async createChildEntity(
    entityType: EntityType,
    parent: AuthorizedAccess<"edit">,
    header: EntityHeader = {},
  ) {
    const [entity] = await this.createChildEntities(entityType, parent, [header]);
    return entity!;
  }

  /** Creates children of one parent in one insert, in the order of `headers`. */
  async createChildEntities(
    entityType: EntityType,
    parent: AuthorizedAccess<"edit">,
    headers: EntityHeader[],
  ) {
    this.writeEffects();
    const rule: RecordType = recordTypes[entityType];
    if (rule.parent !== parent.entity.entityType)
      throw new ValidationError(`A ${entityType} cannot belong to a ${parent.entity.entityType}.`);
    if (!headers.length) return [];
    const parentApps = requiredAppsForEntityType(parent.entity.entityType);
    await requireAppsEnabled(
      this,
      requiredAppsForEntityType(entityType).filter((app) => !parentApps.includes(app)),
    );
    // Set here so the rows can be returned in the order of `headers`.
    const ids = headers.map(() => newId());
    const created = await this.db
      .insert(entities)
      .values(
        headers.map((header, index) => ({
          entityId: ids[index],
          organizationId: this.scope.organizationId,
          entityType,
          accessEntityId: sql`(SELECT access_entity_id FROM ${entities} WHERE organization_id = ${this.scope.organizationId} AND entity_id = ${parent.entity.entityId})`,
          ...this.headerValues(header),
        })),
      )
      .returning();
    const byId = new Map(created.map((entity) => [entity.entityId, entity]));
    return ids.map((id) => byId.get(id)!);
  }

  async deny(
    entityId: string,
    minimum: PermissionLevel = "view",
    options: AccessOptions = {},
  ): Promise<never> {
    await this.requireAccess(entityId, minimum, options);
    throw new AccessDeniedError();
  }

  readable(entityId: SQLWrapper, minimum: PermissionLevel = "view", type?: EntityType) {
    return readableCondition(this.scope, entityId, minimum, type);
  }

  accessLevel(entityId: SQLWrapper) {
    return entityAccessLevel(this.scope, entityId);
  }

  /** Marks the entity as updated. `aspects` names what changed for the record's readers. */
  async touch(entityId: string, aspects?: RecordAspect[]) {
    await this.updateHeader(entityId, {}, aspects);
  }

  /** Marks several entities as updated in one statement. */
  async touchAll(entityIds: string[], aspects: RecordAspect[] = ["detail"]) {
    const ids = [...new Set(entityIds)];
    if (!ids.length) return;
    this.writeEffects();
    const updated = await this.db
      .update(entities)
      .set({ updatedAt: new Date() })
      .where(
        and(
          eq(entities.organizationId, this.scope.organizationId),
          inArray(entities.entityId, ids),
        ),
      )
      .returning({
        entityId: entities.entityId,
        entityType: entities.entityType,
        accessEntityId: entities.accessEntityId,
      });
    if (aspects.length)
      for (const record of updated)
        this.effects.hint(recordHint(this.scope.organizationId, record, aspects));
  }

  /** Changes the header fields that are set and marks the entity as updated. */
  async updateHeader(entityId: string, header: EntityHeader, aspects: RecordAspect[] = ["detail"]) {
    this.writeEffects();
    const [record] = await this.db
      .update(entities)
      // Drizzle leaves out fields that are undefined, so only the supplied ones change.
      .set({
        updatedAt: new Date(),
        title: header.title,
        responsibleActorEntityId: header.responsibleActorEntityId,
      })
      .where(
        and(
          eq(entities.organizationId, this.scope.organizationId),
          eq(entities.entityId, entityId),
        ),
      )
      .returning({
        entityId: entities.entityId,
        entityType: entities.entityType,
        accessEntityId: entities.accessEntityId,
      });
    // No aspects: the caller sends the record's hint itself.
    if (record && aspects.length)
      this.effects.hint(recordHint(this.scope.organizationId, record, aspects));
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function entityCursor(afterEntityId?: string) {
  if (afterEntityId === undefined) return undefined;
  if (!uuidPattern.test(afterEntityId)) throw new ValidationError("Invalid cursor.");
  return afterEntityId;
}

export function pageSize(limit = 50) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new ValidationError("Limit must be an integer from 1 to 100.");
  return limit;
}
