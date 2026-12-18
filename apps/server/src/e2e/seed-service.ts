import { optionalAppIds } from "@substrate/contracts/apps";
import { publicFailure, success, type ServiceResult } from "@substrate/contracts/result";
import * as schema from "@substrate/database/schema";
import {
  ensureHumanActor,
  ensureOrganizationBilling,
  initializeNotificationPreviews,
  type Database,
} from "@substrate/database/trusted";

import { fastHashPassword } from "../auth/fast-test-password";
import { environment } from "../environment";
import { and, eq, sql } from "drizzle-orm";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";

const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;

export const seedActorInput = z.object({
  name: z.string().min(1),
  email: z.email(),
  password: z.string().min(1),
  workspace: z
    .object({
      name: z.string().min(1),
      slug: z.string().min(1),
      enableOptionalApps: z.boolean().optional(),
    })
    .optional(),
  joinOrganizationId: z.string().min(1).optional(),
});

export const seedWorkspaceInput = z.object({
  name: z.string().min(1),
  slug: z.string().min(1),
  enableOptionalApps: z.boolean().optional(),
});

export const seedMessagesInput = z.object({
  organizationId: z.string().min(1),
  conversationId: z.uuid(),
  threadId: z.uuid().optional(),
  bodies: z.array(z.string().min(1)).max(1000),
});

export function signE2eSessionCookie(token: string) {
  const signature = createHmac("sha256", environment.authSecret).update(token).digest("base64");
  const value = encodeURIComponent(`${token}.${signature}`);
  return `better-auth.session_token=${value}; Path=/; HttpOnly; SameSite=Lax`;
}

function readSessionToken(cookieHeader: string | undefined) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith("better-auth.session_token=")) continue;
    const raw = decodeURIComponent(trimmed.slice("better-auth.session_token=".length));
    const dot = raw.lastIndexOf(".");
    if (dot <= 0) return null;
    return raw.slice(0, dot);
  }
  return null;
}

export function createE2eSeedService(db: Database) {
  return {
    async seedActor(input: z.infer<typeof seedActorInput>): Promise<
      ServiceResult<{ userId: string; organizationId: string; organizationName: string }> & {
        sessionToken?: string;
      }
    > {
      const { name, email, password, workspace, joinOrganizationId } = input;
      const userId = randomUUID();
      const token = randomBytes(32).toString("hex");
      const hashedPassword = await fastHashPassword(password);
      const organizationId = workspace ? randomUUID() : (joinOrganizationId ?? "");
      const organizationName = workspace?.name ?? "";

      await db.transaction(async (tx) => {
        await tx.insert(schema.user).values({
          id: userId,
          name,
          email: email.toLowerCase(),
          emailVerified: true,
          role: "user",
          lastOrganizationId: organizationId || null,
        });
        await tx.insert(schema.account).values({
          id: randomUUID(),
          userId,
          accountId: userId,
          providerId: "credential",
          password: hashedPassword,
        });
        await initializeNotificationPreviews(tx, userId);

        if (workspace) {
          await tx.insert(schema.organization).values({
            id: organizationId,
            name: workspace.name,
            slug: workspace.slug,
          });
          await tx.insert(schema.member).values({
            id: randomUUID(),
            organizationId,
            userId,
            role: "owner",
          });
          await ensureOrganizationBilling(tx, organizationId);
          await ensureHumanActor(tx, { organizationId, userId });
          if (workspace.enableOptionalApps !== false) {
            await tx.insert(schema.organizationApps).values(
              optionalAppIds.map((appId) => ({
                organizationId,
                appId,
                enabled: true,
              })),
            );
          }
        } else if (joinOrganizationId) {
          await tx.insert(schema.member).values({
            id: randomUUID(),
            organizationId: joinOrganizationId,
            userId,
            role: "member",
          });
          await ensureHumanActor(tx, { organizationId: joinOrganizationId, userId });
        }

        await tx.insert(schema.session).values({
          id: randomUUID(),
          userId,
          token,
          expiresAt: new Date(Date.now() + sessionLifetimeMs),
          activeOrganizationId: organizationId || null,
        });
      });

      return {
        ...success({ userId, organizationId, organizationName }),
        sessionToken: token,
      };
    },

    async seedWorkspace(
      cookieHeader: string | undefined,
      input: z.infer<typeof seedWorkspaceInput>,
    ): Promise<ServiceResult<{ id: string; name: string }> & { sessionToken?: string }> {
      const existingToken = readSessionToken(cookieHeader);
      if (!existingToken) return publicFailure("UNAUTHENTICATED", "Missing session cookie.");
      const rows = await db
        .select({ userId: schema.session.userId })
        .from(schema.session)
        .where(eq(schema.session.token, existingToken));
      const existing = rows.at(0);
      if (!existing) return publicFailure("UNAUTHENTICATED", "Unknown session.");

      const { name, slug, enableOptionalApps } = input;
      const organizationId = randomUUID();
      const token = randomBytes(32).toString("hex");
      await db.transaction(async (tx) => {
        await tx.insert(schema.organization).values({
          id: organizationId,
          name,
          slug,
        });
        await tx.insert(schema.member).values({
          id: randomUUID(),
          organizationId,
          userId: existing.userId,
          role: "owner",
        });
        await ensureOrganizationBilling(tx, organizationId);
        await ensureHumanActor(tx, { organizationId, userId: existing.userId });
        if (enableOptionalApps !== false) {
          await tx.insert(schema.organizationApps).values(
            optionalAppIds.map((appId) => ({
              organizationId,
              appId,
              enabled: true,
            })),
          );
        }
        await tx
          .update(schema.user)
          .set({ lastOrganizationId: organizationId })
          .where(eq(schema.user.id, existing.userId));
        await tx.insert(schema.session).values({
          id: randomUUID(),
          userId: existing.userId,
          token,
          expiresAt: new Date(Date.now() + sessionLifetimeMs),
          activeOrganizationId: organizationId,
        });
      });

      return { ...success({ id: organizationId, name }), sessionToken: token };
    },

    async seedMessages(
      cookieHeader: string | undefined,
      input: z.infer<typeof seedMessagesInput>,
    ): Promise<ServiceResult<{ ids: string[] }>> {
      const token = readSessionToken(cookieHeader);
      if (!token) return publicFailure("UNAUTHENTICATED", "Missing session cookie.");
      const { organizationId, conversationId, threadId, bodies } = input;
      if (!bodies.length) return success({ ids: [] });

      const rows = await db
        .select({ actorEntityId: schema.actors.entityId })
        .from(schema.session)
        .innerJoin(
          schema.actors,
          and(
            eq(schema.actors.userId, schema.session.userId),
            eq(schema.actors.organizationId, organizationId),
            eq(schema.actors.type, "human"),
          ),
        )
        .where(eq(schema.session.token, token));
      const caller = rows.at(0);
      if (!caller) return publicFailure("UNAUTHENTICATED", "Actor not found.");

      const ids = await db.transaction(async (tx) => {
        await tx
          .insert(schema.messagingParticipants)
          .values({
            conversationId,
            organizationId,
            actorEntityId: caller.actorEntityId,
            actorType: "human",
            consentedAt: new Date(),
          })
          .onConflictDoNothing();

        const values = sql.join(
          bodies.map((body, index) => sql`(${index + 1}::int, ${body}::text)`),
          sql`, `,
        );
        const inserted = await tx.execute<{ id: string }>(sql`
          INSERT INTO ${schema.messagingMessages} (
            id,
            conversation_id,
            author_actor_entity_id,
            author_organization_id,
            body,
            thread_id,
            created_at
          )
          SELECT
            uuidv7(),
            ${conversationId}::uuid,
            ${caller.actorEntityId}::uuid,
            ${organizationId}::text,
            v.body,
            ${threadId ?? null}::uuid,
            clock_timestamp()
          FROM (VALUES ${values}) AS v(ord, body)
          ORDER BY v.ord
          RETURNING id
        `);
        return inserted.map((row) => row.id);
      });

      return success({ ids });
    },
  };
}

export type E2eSeedService = ReturnType<typeof createE2eSeedService>;
