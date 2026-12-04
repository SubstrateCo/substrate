import { result } from "../../../server/integration/test-support/api";
import { createCrm, readCrm } from "../../../server/integration/test-support/crm";
import { callTool, claimTurn, createAgent, finishTurn } from "../test-support/agents/agent-work";
import { post, type Actor } from "../test-support/fixtures";
import { detail, share } from "../test-support/tasks";
import { expect } from "@playwright/test";

export async function inboxDecision(owner: Actor, kind: "question" | "approval" | "recovery") {
  const names = { question: "Nova", approval: "Atlas", recovery: "Scout" };
  const agent = await createAgent(owner, names[kind]);
  const dm = await post<{ id: string }>(owner, "messaging/conversations", {
    kind: "agent_dm",
    agentIds: [agent.id],
  });
  const source = await post<{ id: string }>(owner, "messaging/messages", {
    conversationId: dm.id,
    body: "Help prepare the product launch.",
  });
  const turn = await claimTurn(owner, agent, { ...source, conversationId: dm.id, threadId: null });
  if (kind === "question") {
    await callTool(owner, turn, "reply", {
      body: "The launch announcement is ready. I need your choice before we continue.",
      ask: {
        question: "Which audience should get the launch announcement?",
        options: [{ label: "All customers" }, { label: "Beta customers first" }],
      },
    });
    await finishTurn(owner, turn, { status: "completed", outcome: "asked" });
  } else if (kind === "approval") {
    const response = await owner.request.post("/api/v1/agent-work/device/requests", {
      headers: { "x-substrate-installation": agent.installationId },
      data: {
        organizationId: owner.organizationId,
        installationId: agent.installationId,
        turnId: turn.context.turnId,
        epoch: 1,
        kind: "permission",
        mode: "blocking",
        nativeRequestId: "launch-notes",
        anchorMessageId: source.id,
        conversationId: dm.id,
        payload: {
          type: "approval",
          title: "Allow access to the launch notes?",
          detail: "Atlas needs to read the launch notes folder to check the release risks.",
          options: [
            { id: "once", label: "Allow once", style: "approve" },
            { id: "deny", label: "Deny", style: "deny" },
          ],
        },
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  } else {
    await finishTurn(owner, turn, {
      status: "needs_attention",
      attentionReason: "failed",
      error: "The research service could not be reached. Your draft is safe.",
    });
  }
  return { agent, dm };
}

export async function inboxTasks(owner: Actor, colleague: Actor) {
  const project = await post<{ id: string }>(owner, "tasks/mutations", {
    action: "createProject",
    organizationId: owner.organizationId,
    name: "Product launch",
  });
  await share(owner, project.id, colleague.name, "edit");
  const data = await detail(owner, project.id);
  const self = data.actors.find((actor) => actor.name === owner.name)!;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const inDays = (days: number) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  for (const [title, dueDate] of [
    ["Review the release checklist", "2026-01-01"],
    ["Confirm the customer onboarding flow", today],
    ["Write the launch announcement", inDays(3)],
    ["Plan the quarterly roadmap", inDays(30)],
    ["Tidy the design backlog", null],
  ]) {
    const response = await colleague.request.post("/api/v1/tasks/mutations", {
      data: {
        action: "createTask",
        organizationId: owner.organizationId,
        projectEntityId: project.id,
        title: title!,
        dueDate,
        assigneeActorEntityId: self.entityId,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
  }
  const stages = await result<{ id: string }[]>(await readCrm(owner, "pipeline"));
  const company = await createCrm(owner, { action: "createCompany", name: "Northwind" });
  await createCrm(owner, {
    action: "createDeal",
    title: "Northwind renewal",
    companyEntityId: company.entityId,
    stageId: stages[0]!.id,
    amount: "48000",
    currency: "USD",
    expectedCloseDate: inDays(5),
  });
  return self.entityId;
}
