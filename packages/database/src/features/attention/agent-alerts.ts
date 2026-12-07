import type { OwnerRequestView } from "@substrate/contracts/agent-work";
import {
  hiddenConversation,
  needsYouItems,
  recoverySubject,
  stoppedAgentSubject,
  uncertainItemSubject,
} from "@substrate/contracts/agent-work";
import type { AgentAlert } from "@substrate/contracts/attention";
import { alertsAllowed } from "@substrate/contracts/notifications/alerts";

import { externalAssistants } from "../../core/actors/external-assistants.schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../core/executor";
import { routinesAwaitingApproval } from "../agent-work/routines/awaiting-approval";
import { agentRoutines } from "../agent-work/routines/routines.schema";
import { queryNeedsYou } from "../agent-work/status/needs-you";
import { statusViews } from "../agent-work/status/status";
import {
  accountColumns,
  accountJoin,
  toAccount,
  toWorkspace,
  workspaceColumns,
} from "../notifications/preferences/preferences";
import {
  notificationPreferences,
  notificationWorkspacePreferences,
} from "../notifications/preferences/preferences.schema";
import { attentionWorkspaces } from "./summary";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

type Alert = Omit<AgentAlert, "organizationId" | "alert">;
/** An operating system alert shows a line or two; longer text stays in the Needs you list. */
const bodyLength = 500;

/** A request's text as the Needs you list shows it. A hidden request has no payload to show. */
function requestAlert(request: OwnerRequestView): Alert {
  const payload = request.payload;
  const question = payload?.type === "questions" || request.kind === "question";
  let body = hiddenConversation;
  if (payload?.type === "proposal") body = payload.summary;
  else if (payload?.type === "questions" && payload.questions.length === 1)
    body = payload.questions[0]!.question;
  else if (payload) body = payload.title;
  const agentName = request.agent.name;
  return {
    key: `request:${request.id}`,
    kind: question ? "question" : "approval",
    agentName,
    title: question ? `${agentName} has a question` : `${agentName} needs your approval`,
    // Reference tokens name records by ID; the alert shows a placeholder, as the list does.
    body: body
      .replace(/@\[[^\]]+\]/g, "[Reference]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, bodyLength),
    createdAt: request.createdAt,
  };
}

const recovery = (key: string, agentName: string, body: string, createdAt: string): Alert => ({
  key,
  kind: "recovery",
  agentName,
  title: `${agentName} needs you`,
  body,
  createdAt,
});

/**
 * The owner's agent Needs you items and routines awaiting approval in every workspace, as
 * operating system alerts. Keys are the Focus keys `accountAttention` counts. Each workspace reads
 * the Needs you list, so the text follows its redaction. The statements depend on the number of
 * workspaces, never on the amount of work.
 */
export async function agentWorkAlerts(db: DatabaseExecutor, userId: string): Promise<AgentAlert[]> {
  // Every alert is about one of the person's agents or external assistants: without one there is
  // nothing to read. One statement asks for both.
  const [owned] = await db.execute<{ agents: boolean; assistants: boolean }>(sql`SELECT
    EXISTS (${db
      .select({ id: userAgents.id })
      .from(userAgents)
      .where(and(eq(userAgents.userId, userId), isNull(userAgents.deletedAt)))}) AS agents,
    EXISTS (${db
      .select({ id: externalAssistants.id })
      .from(externalAssistants)
      .where(
        and(eq(externalAssistants.userId, userId), isNull(externalAssistants.deletedAt)),
      )}) AS assistants`);
  if (!owned?.agents && !owned?.assistants) return [];
  const workspaces = await attentionWorkspaces(db, userId);
  if (!workspaces.length) return [];
  const organizationIds = workspaces.map((workspace) => workspace.organizationId);
  const [lists, routines, [account], workspacePreferences] = await Promise.all([
    Promise.all(
      organizationIds.map(async (organizationId) => {
        const identity = { userId, organizationId };
        const [needsYou, statuses] = await Promise.all([
          queryNeedsYou(db, identity, { externalAssistants: owned.assistants }),
          statusViews(db, identity),
        ]);
        return { organizationId, list: needsYouItems(needsYou, statuses) };
      }),
    ),
    routinesAwaitingApproval(db, userId, organizationIds, {
      organizationId: agentRoutines.organizationId,
      name: agentRoutines.name,
      agentName: userAgents.name,
      updatedAt: agentRoutines.updatedAt,
    }),
    db.select(accountColumns).from(notificationPreferences).where(accountJoin(userId)),
    db
      .select({
        organizationId: notificationWorkspacePreferences.organizationId,
        ...workspaceColumns,
      })
      .from(notificationWorkspacePreferences)
      .where(
        and(
          eq(notificationWorkspacePreferences.userId, userId),
          inArray(notificationWorkspacePreferences.organizationId, organizationIds),
        ),
      ),
  ]);
  const now = new Date();
  const accountPreferences = toAccount(account);
  const ownWorkspaces = new Map(
    workspacePreferences.map(({ organizationId, ...row }) => [organizationId, row]),
  );
  const allowed = (organizationId: string) =>
    alertsAllowed({
      account: accountPreferences,
      workspace: toWorkspace(ownWorkspaces.get(organizationId)),
      now,
    });
  const rows = [
    ...lists.flatMap(({ organizationId, list }) =>
      [
        ...list.requests.map(requestAlert),
        ...list.assistantRequests.map(requestAlert),
        ...list.turns.map((turn) =>
          recovery(
            `turn:${turn.id}`,
            turn.agent.name,
            recoverySubject(turn.attentionReason),
            turn.finishedAt ?? turn.createdAt,
          ),
        ),
        ...list.items.map((item) =>
          recovery(`item:${item.id}`, item.agent.name, uncertainItemSubject, item.createdAt),
        ),
        ...list.agents.map((status) =>
          recovery(
            `agent:${status.userAgentId}`,
            status.agent.name,
            stoppedAgentSubject,
            status.updatedAt,
          ),
        ),
      ].map((row) => ({ ...row, organizationId })),
    ),
    ...routines.map((routine): Omit<AgentAlert, "alert"> => ({
      key: `routine:${routine.id}`,
      organizationId: routine.organizationId,
      kind: "routine",
      agentName: routine.agentName,
      title: `${routine.agentName} changed a routine`,
      body: routine.name,
      createdAt: routine.updatedAt.toISOString(),
    })),
  ];
  return rows.map((row) => ({ ...row, alert: allowed(row.organizationId) }));
}
