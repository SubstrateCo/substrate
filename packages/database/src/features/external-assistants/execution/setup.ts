import { agentApps } from "@substrate/contracts/agent-tools";
import { coreAppIds, optionalAppIds, type AppId } from "@substrate/contracts/apps";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { organizationApps } from "../../../core/apps/schema";
import { user } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member, organization } from "../../../core/organizations/schema";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { and, eq, isNull, sql } from "drizzle-orm";

/** What an MCP session of the assistant shows before any tool call: names, apps and instructions. */
export interface ExternalAssistantSetup {
  assistantName: string;
  ownerName: string;
  organizationName: string;
  /** The organization's enabled apps without the ones the owner turned off for the assistant. */
  enabledApps: AppId[];
  /** The owner's instructions for the assistant. */
  ownerInstructions: string;
}

/** The organization's enabled apps, given its enabled optional apps, minus the assistant's. */
function assistantApps(
  enabledOptionalApps: readonly string[],
  assistant: Pick<ExternalAssistantIdentity, "disabledApps">,
): AppId[] {
  const enabled = [
    ...coreAppIds,
    ...optionalAppIds.filter((app) => enabledOptionalApps.includes(app)),
  ];
  return agentApps(enabled, assistant);
}

/**
 * Reads the setup of an authenticated assistant in one query, while its owner is verified and a
 * member. Null when that no longer holds.
 */
export async function externalAssistantSetup(
  db: DatabaseExecutor,
  assistant: Pick<ExternalAssistantIdentity, "assistantId" | "userId" | "organizationId">,
): Promise<ExternalAssistantSetup | null> {
  const [row] = await db
    .select({
      assistantName: externalAssistants.name,
      ownerInstructions: externalAssistants.instructions,
      disabledApps: externalAssistants.disabledApps,
      ownerName: user.name,
      organizationName: organization.name,
      apps: sql<
        string[]
      >`coalesce((SELECT array_agg(${organizationApps.appId}) FROM ${organizationApps}
        WHERE ${organizationApps.organizationId} = ${organization.id} AND ${organizationApps.enabled}), '{}')`,
    })
    .from(externalAssistants)
    .innerJoin(user, and(eq(user.id, externalAssistants.userId), eq(user.emailVerified, true)))
    .innerJoin(
      member,
      and(
        eq(member.userId, externalAssistants.userId),
        eq(member.organizationId, externalAssistants.organizationId),
      ),
    )
    .innerJoin(organization, eq(organization.id, externalAssistants.organizationId))
    .where(
      and(
        eq(externalAssistants.id, assistant.assistantId),
        eq(externalAssistants.userId, assistant.userId),
        eq(externalAssistants.organizationId, assistant.organizationId),
        eq(externalAssistants.enabled, true),
        isNull(externalAssistants.deletedAt),
      ),
    );
  if (!row) return null;
  const { apps, disabledApps, ...setup } = row;
  return { ...setup, enabledApps: assistantApps(apps, { disabledApps }) };
}
