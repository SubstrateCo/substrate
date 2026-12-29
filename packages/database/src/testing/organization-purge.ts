import type { FilePurpose } from "@substrate/contracts/files/input";
import { pictureObjectKey } from "@substrate/contracts/files/pictures";
import { entityTypes, sidebarRecordTypes } from "@substrate/contracts/records";
import { mutateRows } from "@substrate/contracts/tables/input";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { session, user } from "../core/authentication/schema";
import { operatorBillingAudit } from "../core/billing/operator-audit.schema";
import { organizationBilling } from "../core/billing/schema";
import { workspaceContacts } from "../core/contacts/workspace";
import { deviceOrganizationGrants } from "../core/devices/grants.schema";
import { desktopDevices } from "../core/devices/schema";
import {
  featureFlags,
  organizationFlags,
  memberFlags,
  flagAudit,
} from "../core/feature-flags/schema";
import {
  objectExtensionSchemas,
  objectExtensionFields,
  objectExtensionValues,
  objectExtensionReferences,
} from "../core/objects/extensions/schema";
import { organization } from "../core/organizations/schema";
import {
  recordSidebarItems,
  recordSidebarScopes,
  recordSidebarSections,
} from "../core/record-sidebar/schema";
import { RepositoryContext } from "../core/repository-context";
import { finalObjectKey, temporaryObjectKey } from "../core/storage/object-keys";
import { fileUploads, organizationStorage, storedFiles } from "../core/storage/schema";
import { accessRequests } from "../features/access-requests/schema";
import { agentTurns } from "../features/agent-work/turns/turns.schema";
import { insertMessageAttachments } from "../features/files/metadata";
import { messageAttachments } from "../features/files/schema";
import { inboxZeroConfigs, inboxZeroSources } from "../features/inbox-zero/schema";
import {
  managedMcpConnections,
  managedMcpGrants,
  managedMcpAssignments,
  managedMcpOAuthStates,
} from "../features/mcp-connections/schema";
import { createMeetingRepository } from "../features/meetings/repository";
import { messagingMessages, messagingReactions } from "../features/messaging/schema";
import { notifications } from "../features/notifications/schema";
import { objectVariantCatalogs, objectVariantRecords } from "../features/objects/variants/schema";
import { workspaceProjects } from "../features/projects/schema";
import { tablesRepository } from "../features/tables/repository";
import {
  dataTables,
  tableColumns,
  tableRowActors,
  tableRowReferences,
  tableRows,
} from "../features/tables/schema";
import { workspaceTasks } from "../features/tasks/tasks.schema";
import { ownedAgent } from "./agent-work/agents";
import { dmTurn, insertTurn } from "./agent-work/turns";
import type { setupDatabase } from "./database/database";
import { approveFixtureParticipants } from "./messaging";
import { fillExternalConnections } from "./organization-purge-external";
import { recordFixtures } from "./records";
import { eq, inArray, sql } from "drizzle-orm";

type Fixture = ReturnType<typeof setupDatabase>;

/** A stored file of an organization or a person, with the key the upload flow gives it. */
async function storedFile(
  f: Fixture,
  owner: { organizationId: string; actorEntityId: string } | { userId: string },
  purpose: FilePurpose = "file",
) {
  const id = crypto.randomUUID();
  const organizationId = "organizationId" in owner ? owner.organizationId : null;
  const ownerUserId = "userId" in owner ? owner.userId : null;
  const objectKey = finalObjectKey({ id, purpose, ownerUserId, organizationId }, "a".repeat(64));
  await f.db.insert(storedFiles).values({
    id,
    organizationId,
    ownerUserId,
    uploadedByActorEntityId: "actorEntityId" in owner ? owner.actorEntityId : null,
    uploadedBy: ownerUserId,
    purpose,
    filename: purpose === "file" ? "notes.txt" : "picture.webp",
    contentType: purpose === "file" ? "text/plain" : "image/webp",
    size: 10,
    objectKey,
    sha256: "a".repeat(64),
  });
  return { id, objectKey };
}

/**
 * The detail rows of A's records, agent and workspace that the record fixtures do not write. Rows
 * go in directly: the purge reads only their keys.
 */
async function fillRecordDetails(
  f: Fixture,
  x: {
    agent: Awaited<ReturnType<typeof ownedAgent>>;
    hostedByA: string;
    rootInA: string;
    fileA: { id: string };
  },
) {
  const { db } = f;
  const org = f.orgA;
  const [purgeDevice] = await db
    .insert(desktopDevices)
    .values({
      userId: "alice",
      installationId: crypto.randomUUID(),
      name: "Purge device",
      platform: "linux",
    })
    .returning();
  await db
    .insert(deviceOrganizationGrants)
    .values({ organizationId: org, userId: "alice", deviceId: purgeDevice!.id });
  const first = async (type: string) =>
    (
      await db.execute<{ id: string }>(sql`
        SELECT entity_id AS id FROM entities
        WHERE organization_id = ${org} AND entity_type = ${type} ORDER BY created_at LIMIT 1`)
    )[0]!.id;
  const [contact, company, event, project, task] = [
    await first("contact"),
    await first("company"),
    await first("calendar_event"),
    await first("project"),
    await first("task"),
  ];
  const extensionFieldId = crypto.randomUUID();
  const inboxOwner = { organizationId: org, actorEntityId: f.alice };
  await db.insert(inboxZeroConfigs).values({ ...inboxOwner, revision: 1, defaultView: true });
  await db.insert(inboxZeroSources).values([
    {
      ...inboxOwner,
      id: crypto.randomUUID(),
      name: "Project inbox",
      enabled: true,
      kind: "tasks",
      projectEntityId: project,
      position: 0,
    },
    {
      ...inboxOwner,
      id: crypto.randomUUID(),
      name: "Channel inbox",
      enabled: true,
      kind: "channel",
      conversationId: x.hostedByA,
      position: 1,
    },
  ]);
  const [row] = await db
    .select({ entityId: tableRows.entityId, tableEntityId: tableRows.tableEntityId })
    .from(tableRows)
    .where(eq(tableRows.organizationId, org))
    .limit(1);
  const actorColumn = crypto.randomUUID();
  const recordColumn = crypto.randomUUID();
  await db
    .update(dataTables)
    .set({
      description: "Purge table metadata",
      aliases: ["Purge records"],
      terms: [{ name: "Purge", definition: "Remove organization data." }],
      rules: [],
      actions: [],
    })
    .where(eq(dataTables.entityId, row!.tableEntityId));
  await db.insert(tableColumns).values([
    {
      organizationId: org,
      tableEntityId: row!.tableEntityId,
      id: actorColumn,
      position: 1,
      definition: { id: actorColumn, name: "Person", type: "actor", multiple: false },
    },
    {
      organizationId: org,
      tableEntityId: row!.tableEntityId,
      id: recordColumn,
      position: 2,
      definition: {
        id: recordColumn,
        name: "Contact",
        description: "A related contact.",
        inverseName: "Purge records",
        type: "record",
        types: ["contact"],
        multiple: false,
      },
    },
  ]);
  await db.insert(tableRowActors).values({
    organizationId: org,
    tableEntityId: row!.tableEntityId,
    rowEntityId: row!.entityId,
    columnId: actorColumn,
    actorEntityId: f.alice,
  });
  await db.insert(tableRowReferences).values({
    organizationId: org,
    tableEntityId: row!.tableEntityId,
    rowEntityId: row!.entityId,
    columnId: recordColumn,
    referencedEntityId: contact,
    note: "Purge this reference note.",
    position: 0,
  });
  for (const entityType of sidebarRecordTypes) {
    const sidebarScope = {
      organizationId: org,
      actorEntityId: f.alice,
      entityType,
    };
    await db.insert(recordSidebarScopes).values(sidebarScope);
    const [sidebarSection] = await db
      .insert(recordSidebarSections)
      .values({
        ...sidebarScope,
        name: `Personal ${entityType}`,
        position: 0,
      })
      .returning({ id: recordSidebarSections.id });
    await db.insert(recordSidebarItems).values({
      ...sidebarScope,
      recordEntityId: await first(entityType),
      sectionId: sidebarSection!.id,
      sidebarSortKey: "V",
    });
  }
  await db.insert(objectExtensionSchemas).values({
    organizationId: org,
    objectKey: "company",
    retiredFieldIds: ["website"],
  });
  await db.insert(objectExtensionFields).values({
    organizationId: org,
    objectKey: "company",
    fieldId: extensionFieldId,
    owner: "purge-fixture",
    definition: {
      id: extensionFieldId,
      name: "Contact",
      type: "record",
      types: ["contact"],
      multiple: false,
    },
  });
  await db.insert(objectExtensionValues).values({
    organizationId: org,
    objectKey: "company",
    entityId: company,
  });
  await db.insert(objectExtensionReferences).values({
    organizationId: org,
    objectKey: "company",
    entityId: company,
    fieldId: extensionFieldId,
    referencedEntityId: contact,
    position: 0,
  });
  const [taskScope] = await db.execute<{ id: string }>(sql`
    SELECT access_entity_id AS id FROM entities
    WHERE organization_id = ${org} AND entity_id = ${task}`);
  const variantId = crypto.randomUUID();
  await db
    .insert(objectVariantCatalogs)
    .values({
      organizationId: org,
      objectKey: "task",
      scopeId: taskScope!.id,
      catalog: {
        variants: [{ id: variantId, name: "Purge variant", fields: [] }],
        lifecycles: [],
      },
    })
    .onConflictDoNothing();
  await db
    .insert(objectVariantRecords)
    .values({
      organizationId: org,
      objectKey: "task",
      scopeId: taskScope!.id,
      entityId: task,
      variantId,
      revision: 1,
    })
    .onConflictDoNothing();
  await db.insert(accessRequests).values({
    organizationId: org,
    resourceEntityId: project,
    requesterActorEntityId: f.bob,
    level: "view",
    reason: "Review this project.",
  });
  const turn = await insertTurn(db, x.agent, dmTurn(x.hostedByA));
  await db
    .update(agentTurns)
    .set({
      collaborationRootTurnId: turn.id,
      collaborationState: "active",
      quotaFailure: { poolId: "plan", meterId: "weekly", resetsAt: "2026-12-18T09:00:00Z" },
    })
    .where(eq(agentTurns.id, turn.id));
  const { agentId, actorId } = x.agent;
  const connectionId = crypto.randomUUID();
  await db.insert(managedMcpConnections).values({
    organizationId: org,
    id: connectionId,
    ownerUserId: "alice",
    name: "Purge connector",
    tier: "personal",
    endpoint: "https://mcp.example.com",
    auth: "oauth",
    tools: ["search"],
    encryptedSecret: "encrypted-client",
  });
  await db.insert(managedMcpGrants).values({
    organizationId: org,
    connectionId,
    userId: "alice",
    encryptedGrant: "encrypted-grant",
  });
  await db.insert(managedMcpAssignments).values({
    organizationId: org,
    connectionId,
    userId: "alice",
    agentId,
  });
  await db.insert(managedMcpOAuthStates).values({
    organizationId: org,
    connectionId,
    userId: "alice",
    stateHash: crypto.randomUUID(),
    encryptedState: "encrypted-state",
    expiresAt: new Date(Date.now() + 60_000),
    revision: 1,
    grantVersion: 1,
  });
  await db.execute(sql`UPDATE user_agents SET is_default = true WHERE id = ${agentId}`);
  const day = new Date(Date.now() + 24 * 60 * 60_000).toISOString();
  const { contactAddresses, contactUrls, contactIdentifiers, contactAffiliations } =
    workspaceContacts(org);
  await db.execute(sql`
    WITH contact_address AS (
      INSERT INTO ${contactAddresses} (organization_id, contact_entity_id, city)
      VALUES (${org}, ${contact}, 'Oslo')
    ), contact_url AS (
      INSERT INTO ${contactUrls} (organization_id, contact_entity_id, url)
      VALUES (${org}, ${contact}, 'https://example.com')
    ), contact_identifier AS (
      INSERT INTO ${contactIdentifiers} (organization_id, contact_entity_id, type, value)
      VALUES (${org}, ${contact}, 'email', 'ada@example.com')
    ), affiliation AS (
      INSERT INTO ${contactAffiliations} (organization_id, contact_entity_id, company_entity_id)
      VALUES (${org}, ${contact}, ${company})
    ), attendee AS (
      INSERT INTO calendar_event_attendees
        (organization_id, event_entity_id, email, normalized_email, response_status)
      VALUES (${org}, ${event}, 'Ada@example.com', 'ada@example.com', 'accepted')
    ), discussion_default AS (
      INSERT INTO discussion_agent_defaults (organization_id, container_entity_id, agent_actor_entity_id)
      VALUES (${org}, ${project}, ${actorId})
    ), reference AS (
      INSERT INTO message_entity_references (organization_id, conversation_id, message_id,
        entity_id, entity_type, purpose, created_by_actor_entity_id)
       VALUES (${org}, ${x.hostedByA}, ${x.rootInA}, ${task}, 'task', 'source', ${f.alice})
    ), fixed_discussion AS (
      UPDATE ${workspaceTasks(org)} SET source_thread_discussion = true WHERE entity_id = ${task}
    ), discussion_reference AS (
      INSERT INTO message_entity_references (organization_id, conversation_id, message_id,
        entity_id, entity_type, purpose, created_by_actor_entity_id)
      VALUES (${org}, ${x.hostedByA}, ${x.rootInA}, ${task}, 'task', 'discussion', ${f.alice})
    ), record_attachment AS (
      INSERT INTO entity_attachments (organization_id, entity_id, file_organization_id, file_id,
        added_by_actor_entity_id, position)
      VALUES (${org}, ${task}, ${org}, ${x.fileA.id}, ${f.alice}, 0)
    ), request AS (
      INSERT INTO agent_requests (organization_id, user_agent_id, owner_user_id,
        agent_actor_entity_id, session_key, turn_id, kind, mode, conversation_id,
        anchor_message_id, payload)
      VALUES (${org}, ${agentId}, 'alice', ${actorId}, 'dm', ${turn.id}, 'question', 'async',
        ${x.hostedByA}, ${x.rootInA}, '{}')
    ), routine AS (
      INSERT INTO agent_routines (organization_id, user_agent_id, agent_actor_entity_id,
        owner_user_id, name, prompt, cron, timezone, destination_conversation_id)
      VALUES (${org}, ${agentId}, ${actorId}, 'alice', 'Digest', 'Summarize', '0 9 * * *', 'UTC',
        ${x.hostedByA})
    ), subscription AS (
      INSERT INTO agent_subscriptions (organization_id, user_agent_id, agent_actor_entity_id,
        owner_user_id, scope, scope_conversation_id, filter, status, created_by,
        destination_conversation_id)
      VALUES (${org}, ${agentId}, ${actorId}, 'alice', 'conversation', ${x.hostedByA},
        '{"groups":["comments"],"changedFields":[],"taskStatus":null,"rootMessagesOnly":false}', 'active', 'owner', ${x.hostedByA})
    ), object_subscription AS (
      INSERT INTO agent_subscriptions (organization_id, user_agent_id, agent_actor_entity_id,
        owner_user_id, scope, entity_types, filter, status, created_by, destination_conversation_id)
      VALUES (${org}, ${agentId}, ${actorId}, 'alice', 'type', '["company"]', '{"groups":["content"],"changedFields":[],"taskStatus":null,"rootMessagesOnly":false}',
        'active', 'owner', ${x.hostedByA})
      RETURNING organization_id, id
    ), object_binding AS (
      INSERT INTO agent_object_bindings (organization_id, subscription_id, revision,
        subscription_revision, definition_id, fields, conditions)
      SELECT organization_id, id, 1, 1, 'company', '[{"id":"domain","type":"text"}]', '[]'
      FROM object_subscription
    ), automatic_follow AS (
      INSERT INTO agent_subscriptions (organization_id, user_agent_id, agent_actor_entity_id,
        owner_user_id, scope, scope_conversation_id, scope_thread_id, filter, status, created_by,
        destination_conversation_id, destination_thread_id, automatic_slot, expires_at)
      VALUES (${org}, ${agentId}, ${actorId}, 'alice', 'conversation', ${x.hostedByA}, ${x.rootInA},
        '{"groups":["comments"],"changedFields":[],"taskStatus":null,"rootMessagesOnly":false}', 'active', 'owner', ${x.hostedByA}, ${x.rootInA}, 1, ${day})
    ), source_message AS (
      INSERT INTO agent_turn_source_messages (organization_id, turn_id, conversation_id, message_id)
      VALUES (${org}, ${turn.id}, ${x.hostedByA}, ${x.rootInA})
    ), work_item AS (
      INSERT INTO agent_work_items (organization_id, user_agent_id, agent_actor_entity_id,
        owner_user_id, session_id, source, source_ref, lane, dedupe_key, available_at,
        deadline_at, turn_id, collaboration_root_turn_id)
      VALUES (${org}, ${agentId}, ${actorId}, 'alice', ${turn.sessionId}, 'message', '{}',
        'interactive', ${crypto.randomUUID()}, now(), ${day}, ${turn.id}, ${turn.id})
    ), push AS (
      INSERT INTO agent_pushes (organization_id, user_id, key) VALUES (${org}, 'alice', 'push')
    ), invite AS (
      INSERT INTO invitation (id, organization_id, email, inviter_id, expires_at)
      VALUES ('invite-a', ${org}, 'new@example.com', 'alice', ${day})
    ), connection_invite AS (
      INSERT INTO connection_invitations (organization_id, inviter_id, email,
        target_organization_id, expires_at)
      VALUES (${org}, 'alice', 'outside@example.com', ${f.orgB}, ${day})
    ), notification_preferences AS (
      INSERT INTO notification_workspace_preferences (organization_id, user_id)
      VALUES (${org}, 'alice')
    )
    INSERT INTO presence_preferences (organization_id, user_id) VALUES (${org}, 'alice')`);
}

/** Billing and storage counters for both organizations: B's must survive A's purge. */
async function fillBilling(f: Fixture) {
  const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60_000);
  await f.db.insert(organizationBilling).values([
    {
      organizationId: f.orgA,
      trialEndsAt,
      stripeCustomerId: "cus_a",
      stripeSubscriptionId: "sub_a",
      subscriptionStatus: "active",
      everPaid: true,
    },
    { organizationId: f.orgB, trialEndsAt },
  ]);
  await f.db.insert(organizationStorage).values([
    { organizationId: f.orgA, usedBytes: 10 },
    { organizationId: f.orgB, usedBytes: 20 },
  ]);
  const flagKey = "purge.test";
  await f.db.insert(featureFlags).values({ key: flagKey, name: "Purge", description: "" });
  for (const [organizationId, userId] of [
    [f.orgA, "alice"],
    [f.orgB, "outsider"],
  ] as const) {
    await f.db.insert(organizationFlags).values({ flagKey, organizationId, enabled: true });
    await f.db.insert(memberFlags).values({ flagKey, organizationId, userId, enabled: false });
    await f.db.insert(flagAudit).values({
      flagKey,
      organizationId,
      targetUserId: userId,
      operatorEmail: "op@example.com",
      action: "override",
      reason: "Test",
    });
  }
  const facts = {
    complimentary: false,
    complimentaryUntil: null,
    complimentaryNote: null,
    trialEndsAt: trialEndsAt.toISOString(),
    subscriptionStatus: null,
  };
  await f.db.insert(operatorBillingAudit).values(
    [f.orgA, f.orgB].map((organizationId) => ({
      organizationId,
      operatorUserId: "alice",
      operatorEmail: "alice@example.com",
      action: "uncomp" as const,
      reason: "Grant ended",
      before: facts,
      after: facts,
    })),
  );
}

/** What A's people leave in B's conversation and call: a sidebar place, read state, media. */
async function fillPartnerState(
  f: Fixture,
  x: { hostedByB: string; rootInB: string; keptInB: string },
) {
  const { db } = f;
  await db.execute(sql`
    WITH section AS (
      INSERT INTO messaging_sidebar_sections (organization_id, actor_entity_id, name, position)
      VALUES (${f.orgA}, ${f.alice}, 'Partners', 0) RETURNING id
    ), filed AS (
      UPDATE messaging_participants SET sidebar_section_id = (SELECT id FROM section)
      WHERE conversation_id = ${x.hostedByB} AND actor_entity_id = ${f.alice}
    ), read AS (
      INSERT INTO messaging_read_positions
        (conversation_id, organization_id, actor_entity_id, message_id, message_created_at)
      VALUES (${x.hostedByB}, ${f.orgA}, ${f.alice}, ${x.keptInB}, now())
      ON CONFLICT DO NOTHING
    ), follower AS (
      INSERT INTO messaging_thread_followers
        (conversation_id, thread_id, organization_id, actor_entity_id, following)
      VALUES (${x.hostedByB}, ${x.rootInB}, ${f.orgA}, ${f.alice}, true)
      ON CONFLICT DO NOTHING
    )
    INSERT INTO messaging_thread_read_positions (conversation_id, thread_id, organization_id,
      actor_entity_id, message_id, message_created_at)
    VALUES (${x.hostedByB}, ${x.rootInB}, ${f.orgA}, ${f.alice}, ${x.rootInB}, now())
    ON CONFLICT DO NOTHING`);
  // In B's call, A publishes audio, and B demands and pulls it.
  const [call] = await db.execute<{
    a: string;
    b: string;
    aConnection: string;
    bConnection: string;
    organizationId: string;
  }>(sql`
    SELECT a.id AS a, b.id AS b, a_connection.id AS "aConnection",
      b_connection.id AS "bConnection", a.organization_id AS "organizationId"
    FROM meeting_endpoints a
    JOIN meeting_endpoints b ON b.call_id = a.call_id AND b.actor_entity_id = ${f.outsider}
    JOIN meeting_connections a_connection ON a_connection.endpoint_id = a.id
    JOIN meeting_connections b_connection ON b_connection.endpoint_id = b.id
    WHERE a.actor_entity_id = ${f.alice} AND a.organization_id = ${f.orgB}
      AND a_connection.provider_session_id = 'sfu-a-in-b'`);
  await db.execute(sql`
    WITH source AS (
      INSERT INTO meeting_tracks (organization_id, endpoint_id, connection_id, kind, state, mid)
      VALUES (${call!.organizationId}, ${call!.a}, ${call!.aConnection}, 'audio', 'active', '0')
      RETURNING id
    ), pull AS (
      INSERT INTO meeting_tracks (organization_id, endpoint_id, connection_id, source_track_id,
        kind, state, mid)
      VALUES (${call!.organizationId}, ${call!.b}, ${call!.bConnection},
        (SELECT id FROM source), 'audio', 'active', '1')
    )
    INSERT INTO meeting_demands (organization_id, receiver_endpoint_id, source_endpoint_id, kind)
    VALUES (${call!.organizationId}, ${call!.b}, ${call!.a}, 'audio')`);
}

/** Distinct records that still await the contact copy. The local records use the application writers. */
async function fillPreCutoverContacts(ctx: RepositoryContext) {
  const { organizationId } = ctx.scope;
  const contact = await ctx.createEntity("contact", { title: "Pre-cutover contact" });
  const company = await ctx.createEntity("company", { title: "Pre-cutover company" });
  await ctx.db.execute(sql`
    WITH person AS (
      INSERT INTO public.contacts (organization_id, entity_id)
      VALUES (${organizationId}, ${contact.entityId})
    ), business AS (
      INSERT INTO public.companies (organization_id, entity_id, entity_type)
      VALUES (${organizationId}, ${company.entityId}, 'company')
    ), address AS (
      INSERT INTO public.contact_addresses (organization_id, contact_entity_id, city)
      VALUES (${organizationId}, ${contact.entityId}, 'Bergen')
    ), url AS (
      INSERT INTO public.contact_urls (organization_id, contact_entity_id, url)
      VALUES (${organizationId}, ${contact.entityId}, 'https://legacy.example.com')
    ), identifier AS (
      INSERT INTO public.contact_identifiers (organization_id, contact_entity_id, type, value)
      VALUES (${organizationId}, ${contact.entityId}, 'email', 'legacy@example.com')
    )
    INSERT INTO public.contact_affiliations (organization_id, contact_entity_id, company_entity_id)
    VALUES (${organizationId}, ${contact.entityId}, ${company.entityId})
  `);
}

/**
 * Fills organization A with every kind of data a workspace holds, connects it to organization B,
 * and has each organization write into a conversation the other hosts. Organization B also keeps
 * data of its own that a purge of A must not touch.
 */
export async function organizationPurgeFixture(f: Fixture) {
  const { db } = f;
  const ctx = new RepositoryContext(db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
  const records: string[] = [];
  for (const type of entityTypes) {
    if (type === "actor") continue;
    const record = await recordFixtures[type](ctx);
    records.push(record.entityId);
    // Even a table with no columns has physical row storage that the purge must remove.
    if (type === "table")
      await tablesRepository(ctx).mutate(
        mutateRows.parse({
          requestId: crypto.randomUUID(),
          tableId: record.entityId,
          expectedSchemaVersion: 1,
          mutations: [{ action: "create", values: {} }],
        }),
      );
  }
  const alice = f.forActor(f.alice);
  await alice.links.create({ entityId: records[0]!, otherEntityId: records[1]! });

  // A project with an icon, and a task with a subtask.
  const projects = workspaceProjects(f.orgA);
  const project = await alice.projects.create({ name: "Icons" });
  const configuration = standardTaskConfiguration(project.entityId);
  await db
    .update(projects)
    .set({
      image: `/api/v1/files/pictures/project-icon/${project.entityId}?v=${crypto.randomUUID()}`,
      taskConfiguration: {
        layouts: configuration.layouts,
        layoutByVariant: configuration.layoutByVariant,
        positions: { [configuration.layouts[0]!.id]: { x: 25, y: 40 } },
      },
      taskConfigurationRevision: 1,
    })
    .where(eq(projects.entityId, project.entityId));
  const parent = await alice.tasks.create({ projectEntityId: project.entityId, title: "Parent" });
  await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Child",
    parentTaskEntityId: parent.entityId,
  });
  const other = f.forActor(f.outsider, f.orgB);
  const keptProject = await other.projects.create({ name: "Keep" });
  await other.tasks.create({ projectEntityId: keptProject.entityId, title: "Keep" });
  await recordFixtures.table_row(
    new RepositoryContext(db, {
      organizationId: f.orgB,
      actorEntityId: f.outsider,
      userId: "outsider",
    }),
  );

  // Purge must also remove distinct records still awaiting the workspace copy.
  const original = await ctx.createEntity("project", { title: "Before cutover" });
  const access = await ctx.requireAccess(original.entityId, "edit");
  const originalTask = await ctx.createChildEntity("task", access);
  await db.execute(sql`INSERT INTO public.projects (organization_id, entity_id)
    VALUES (${f.orgA}, ${original.entityId})`);
  await db.execute(sql`INSERT INTO public.tasks (organization_id, entity_id, project_entity_id)
    VALUES (${f.orgA}, ${originalTask.entityId}, ${original.entityId})`);

  const agent = await ownedAgent(f);

  // Files: a logo, a workspace file, an unfinished upload, and a person's own avatar.
  const logo = await storedFile(
    f,
    { organizationId: f.orgA, actorEntityId: f.alice },
    "organization-logo",
  );
  await db
    .update(organization)
    .set({ logo: `/api/v1/files/pictures/organization-logo/${f.orgA}?v=${crypto.randomUUID()}` })
    .where(eq(organization.id, f.orgA));
  const fileA = await storedFile(f, { organizationId: f.orgA, actorEntityId: f.alice });
  const fileB = await storedFile(f, { organizationId: f.orgB, actorEntityId: f.outsider });
  const avatar = await storedFile(f, { userId: "alice" }, "avatar");
  const uploadId = crypto.randomUUID();
  const upload = {
    id: uploadId,
    purpose: "file" as const,
    ownerUserId: null,
    organizationId: f.orgA,
  };
  await db.insert(fileUploads).values({
    ...upload,
    uploadedBy: "alice",
    filename: "draft.txt",
    contentType: "text/plain",
    size: 5,
    temporaryKey: temporaryObjectKey(upload),
    expiresAt: new Date(Date.now() + 60_000),
  });

  // A channel each organization hosts and shares with the other.
  const chatA = f.messaging("alice");
  const chatB = f.messaging("outsider", f.orgB);
  const hostedByA = await chatA.createConversation({
    kind: "channel",
    name: "Hosted by A",
    private: true,
    emails: ["bob@example.com", "outside@example.com"],
  });
  const hostedByB = await chatB.createConversation({
    kind: "channel",
    name: "Hosted by B",
    private: true,
    emails: ["alice@example.com"],
  });
  const startedByA = await chatB.createConversation({
    kind: "channel",
    name: "Call started by A",
    private: true,
    emails: ["alice@example.com"],
  });
  for (const id of [hostedByA.id, hostedByB.id, startedByA.id])
    await approveFixtureParticipants(db, id);

  const rootInA = await chatA.sendMessage(hostedByA.id, "A root");
  await chatB.sendMessage(
    hostedByA.id,
    "B reply in A",
    rootInA.id,
    crypto.randomUUID(),
    [],
    rootInA.id,
  );
  const rootOfBInA = await chatB.sendMessage(hostedByA.id, "B root in A");
  const rootOfAInB = await chatA.sendMessage(hostedByB.id, "A root in B");
  await chatB.sendMessage(hostedByB.id, "B reply to A in B", rootOfAInB.id);
  const rootInB = await chatB.sendMessage(hostedByB.id, "B root");
  const replyOfAInB = await chatA.sendMessage(hostedByB.id, "A reply in B", rootInB.id);
  await chatB.sendMessage(
    hostedByB.id,
    "Still here",
    rootInB.id,
    crypto.randomUUID(),
    [],
    replyOfAInB.id,
  );
  const settledInB = await chatB.sendMessage(hostedByB.id, "B settled by A");
  const keptInB = await chatB.sendMessage(hostedByB.id, "B kept");
  await f.db.insert(notifications).values([
    {
      organizationId: f.orgB,
      recipientActorEntityId: f.outsider,
      kind: "reaction",
      eventKey: `reaction:${keptInB.id}:${f.alice}`,
      messageId: keptInB.id,
      reactionActorOrganizationId: f.orgA,
      reactionActorEntityId: f.alice,
      reactionEmoji: "👍",
      groupKey: `reaction:${keptInB.id}:👍`,
      actorOrganizationId: f.orgA,
      actorEntityId: f.alice,
    },
    {
      organizationId: f.orgA,
      recipientActorEntityId: f.alice,
      kind: "reaction",
      eventKey: `reaction:${rootInA.id}:${f.outsider}`,
      messageId: rootInA.id,
      reactionActorOrganizationId: f.orgB,
      reactionActorEntityId: f.outsider,
      reactionEmoji: "👍",
      groupKey: `reaction:${rootInA.id}:👍`,
      actorOrganizationId: f.orgB,
      actorEntityId: f.outsider,
    },
  ]);
  await db
    .update(messagingMessages)
    .set({ settledAt: new Date(), settledByActorEntityId: f.alice })
    .where(eq(messagingMessages.id, settledInB.id));
  await db.insert(messagingReactions).values([
    { conversationId: hostedByB.id, messageId: keptInB.id, actorEntityId: f.alice, emoji: "👍" },
    { conversationId: hostedByA.id, messageId: rootInA.id, actorEntityId: f.outsider, emoji: "👍" },
    { conversationId: hostedByB.id, messageId: keptInB.id, actorEntityId: f.outsider, emoji: "🎉" },
  ]);
  await insertMessageAttachments(
    db,
    {
      conversationId: hostedByB.id,
      messageId: replyOfAInB.id,
      fileOrganizationId: f.orgA,
      addedByActorEntityId: f.alice,
    },
    [fileA.id],
  );
  await insertMessageAttachments(
    db,
    {
      conversationId: hostedByA.id,
      messageId: rootOfBInA.id,
      fileOrganizationId: f.orgB,
      addedByActorEntityId: f.outsider,
    },
    [fileB.id],
  );
  await db.update(messageAttachments).set({
    transcription: {
      id: crypto.randomUUID(),
      provider: "hex",
      status: "completed",
      requestedAt: new Date().toISOString(),
      text: "Private voice note transcript",
    },
  });

  // Live calls: A hosts one with B in it, A joins B's call, and A starts a call B hosts.
  const meetings = (userId: string, organizationId: string) =>
    createMeetingRepository(db, { userId, organizationId });
  const meetingsA = meetings("alice", f.orgA);
  const meetingsB = meetings("outsider", f.orgB);
  const providerSessionIds: string[] = [];
  const turnUsernames: string[] = [];
  async function joinWithMedia(organizationId: string, conversationId: string, label: string) {
    const repository = organizationId === f.orgA ? meetingsA : meetingsB;
    turnUsernames.push(`turn-${label}`);
    const joined = await repository.join(conversationId, `turn-${label}`, undefined, undefined, 15);
    const input = {
      organizationId,
      conversationId,
      callId: joined.snapshot.call!.id,
      participantId: joined.participantId,
    };
    const reserved = await repository.reserve(input, "connect", undefined, "send");
    providerSessionIds.push(`sfu-${label}`);
    await repository.attachSession(
      reserved.connection.id,
      reserved.operationId,
      `sfu-${label}`,
      "test",
    );
    await repository.finish(
      { ...input, connectionId: reserved.connection.id },
      reserved.operationId,
      [],
      false,
    );
  }
  await meetingsA.enable(hostedByA.id);
  await meetingsB.enable(hostedByB.id);
  await meetingsB.enable(startedByA.id);
  await joinWithMedia(f.orgA, hostedByA.id, "a-host");
  await joinWithMedia(f.orgB, hostedByA.id, "b-in-a");
  await joinWithMedia(f.orgB, hostedByB.id, "b-host");
  await joinWithMedia(f.orgA, hostedByB.id, "a-in-b");
  await joinWithMedia(f.orgA, startedByA.id, "a-starts-b");
  await joinWithMedia(f.orgB, startedByA.id, "b-joins-a-start");

  await fillBilling(f);
  await fillRecordDetails(f, { agent, hostedByA: hostedByA.id, rootInA: rootInA.id, fileA });
  await fillPreCutoverContacts(ctx);
  await fillExternalConnections(f);
  await fillPartnerState(f, {
    hostedByB: hostedByB.id,
    rootInB: rootInB.id,
    keptInB: keptInB.id,
  });

  // People who used A last, and a signed-in session in A. B's member uses B.
  await db
    .update(user)
    .set({ lastOrganizationId: f.orgA })
    .where(inArray(user.id, ["alice", "bob"]));
  await db.update(user).set({ lastOrganizationId: f.orgB }).where(eq(user.id, "outsider"));
  await db.insert(session).values([
    {
      id: "alice-session",
      token: "alice-token",
      userId: "alice",
      expiresAt: new Date(Date.now() + 60_000),
      activeOrganizationId: f.orgA,
    },
    {
      id: "outsider-session",
      token: "outsider-token",
      userId: "outsider",
      expiresAt: new Date(Date.now() + 60_000),
      activeOrganizationId: f.orgB,
    },
  ]);

  const projectIds = (
    await db
      .select({ entityId: projects.entityId })
      .from(projects)
      .where(eq(projects.organizationId, f.orgA))
  ).map((row) => row.entityId);
  return {
    agent,
    conversations: { hostedByA, hostedByB, startedByA },
    messages: { rootOfAInB, replyOfAInB, rootInB, settledInB, keptInB },
    files: { logo, fileA, fileB, avatar },
    /** The objects the purge of A must delete, apart from those under A's prefixes. */
    pictureKeys: [
      pictureObjectKey("organization-logo", f.orgA),
      pictureObjectKey("project-icon", original.entityId),
      ...projectIds.map((id) => pictureObjectKey("project-icon", id)),
    ],
    temporaryKey: temporaryObjectKey(upload),
    /** Media of the calls A hosts, joins, or starts: all of it ends with the purge. */
    providerSessionIds: providerSessionIds.filter((id) => id !== "sfu-b-host"),
    turnUsernames: turnUsernames.filter((name) => name !== "turn-b-host"),
  };
}
