import {
  deleteAgentInput,
  listAgentsInput,
  saveAgentInput,
  saveAgentTriggersInput,
  setAgentHomeInput,
  updateAgentInput,
} from "@substrate/contracts/agents";
import { searchSkillsInput } from "@substrate/contracts/agents/skill-catalog";
import { createExternalAssistantInput } from "@substrate/contracts/external-assistants";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { respond, v } from "../../shared/http";
import type { AgentService } from "./service";
import type { SkillCatalogService } from "./skill-catalog-service";
import { Hono } from "hono";

export function createAgentsRoutes(
  service: AgentService,
  ep: Endpoints,
  skills: SkillCatalogService,
) {
  return new Hono()
    .get("/host/catalog", ...ep.device("query", workspaceInput, (s) => s.device.catalog()))
    .post("/skills/search", v("json", searchSkillsInput), ep.scopes.user(), async (c) => {
      const reply = await skills.search(c.var.scope.userId, c.req.valid("json").query);
      if (reply.retryAfterSeconds) {
        c.header("Retry-After", String(reply.retryAfterSeconds));
        c.header("X-RateLimit-Remaining", "0");
      }
      return respond(c, reply.result);
    })
    .get("/devices", ...ep.user((s) => s.owner.agents.listDevices()))
    .post("/list", ...ep.userJson(listAgentsInput, service.listAgents))
    .post(
      "/actors/save",
      ...ep.userWrite(saveAgentInput, (s, input) => s.owner.agents.saveAgent(input)),
    )
    .post(
      "/actors/update",
      ...ep.userWrite(updateAgentInput, (s, input) => s.owner.agents.updateAgent(input)),
    )
    .post(
      "/actors/external",
      ...ep.userJson(createExternalAssistantInput, service.createExternalAgent),
    )
    .post(
      "/actors/delete",
      ...ep.userWrite(deleteAgentInput, (s, input) => s.owner.agents.deleteAgent(input.id)),
    )
    .post(
      "/actors/triggers",
      ...ep.userWrite(saveAgentTriggersInput, (s, input) => s.owner.agents.saveTriggers(input)),
    )
    .post(
      "/actors/home",
      ...ep.userWrite(setAgentHomeInput, (s, input) =>
        s.owner.agents.setHomeDevice(input.id, input.deviceId),
      ),
    );
}
