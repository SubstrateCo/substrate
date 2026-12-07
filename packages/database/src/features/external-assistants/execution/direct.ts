import type { AppId } from "@substrate/contracts/apps";
import { externalMcpUrl, type SignalUrlStatus } from "@substrate/contracts/external-assistants";
import {
  EXTERNAL_GUIDANCE_VERSION,
  externalSkill,
  externalSkillNames,
} from "@substrate/contracts/external-assistants/guidance";
import type {
  ExternalToolInput,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";

import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { organization } from "../../../core/organizations/schema";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { notificationPreferences } from "../../notifications/preferences/preferences.schema";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { and, eq } from "drizzle-orm";

/**
 * How an assistant learns about new work. The server supplies it; without it, an assistant has no
 * signal URL and polls get_inbox. `tx` is the call's transaction.
 */
export interface ReceivingTools {
  status(tx: DatabaseExecutor): Promise<SignalUrlStatus>;
  configure(
    tx: DatabaseExecutor,
    input: ExternalToolInput<"configure_receiving">,
  ): Promise<ExternalToolOutput<"configure_receiving">>;
}

const pollAfterSeconds = 60;

/** configure_receiving while the server offers no signal URLs. */
export async function pollingOnly(
  input: ExternalToolInput<"configure_receiving">,
): Promise<ExternalToolOutput<"configure_receiving">> {
  return {
    signalUrl: null,
    signalUrlStatus: "missing",
    pollAfterSeconds,
    nextStep: input.signalUrl
      ? `Signal URLs are not available yet. Call get_inbox every ${pollAfterSeconds} seconds instead.`
      : null,
  };
}

export async function overview(
  db: DatabaseExecutor,
  assistant: ExternalAssistantIdentity,
  owner: { name: string },
  enabledApps: readonly AppId[],
  receiving: ReceivingTools | undefined,
  /** The server's public base URL, never a request header. */
  serverUrl: string,
): Promise<ExternalToolOutput<"get_overview">> {
  // The owner's human actor, the organization's name and the owner's time zone, in one read.
  const [row] = await db
    .select({
      organizationName: organization.name,
      ownerActorId: actors.entityId,
      timeZone: notificationPreferences.timeZone,
    })
    .from(organization)
    .innerJoin(
      actors,
      and(
        eq(actors.organizationId, organization.id),
        eq(actors.userId, assistant.userId),
        eq(actors.type, "human"),
      ),
    )
    .leftJoin(notificationPreferences, eq(notificationPreferences.userId, assistant.userId))
    .where(eq(organization.id, assistant.organizationId));
  if (!row) throw new AccessDeniedError();
  return {
    assistant: {
      id: assistant.assistantId,
      name: assistant.name,
      provider: assistant.provider,
      actorId: assistant.actorEntityId,
      mcpUrl: externalMcpUrl(serverUrl, assistant.assistantId),
    },
    owner: { actorId: row.ownerActorId, name: owner.name },
    organization: { id: assistant.organizationId, name: row.organizationName },
    enabledApps: [...enabledApps],
    guidanceVersion: EXTERNAL_GUIDANCE_VERSION,
    receiving: { signalUrl: receiving ? await receiving.status(db) : "missing" },
    time: { utc: new Date().toISOString(), ownerTimezone: row.timeZone },
  };
}

export function skill(
  input: ExternalToolInput<"get_skill">,
  enabledApps: readonly AppId[],
): ExternalToolOutput<"get_skill"> {
  const found = externalSkill(input.name, enabledApps);
  if (!found)
    throw new ValidationError(
      `There is no skill named ${JSON.stringify(input.name)}. Use one of: ${externalSkillNames(enabledApps).join(", ")}.`,
    );
  return { ...found, version: EXTERNAL_GUIDANCE_VERSION };
}
