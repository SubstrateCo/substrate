import {
  closeRequestInput,
  deviceHeartbeatInput,
  openRequestInput,
  ownerScopeInput,
  registerDeviceInput,
  requestAnswersInput,
  respondRequestInput,
  sourcesInput,
  workParams,
} from "@substrate/contracts/agent-work";

import type { Endpoints } from "../../shared/endpoint";
import { createHostRoutes } from "./host-routes";
import type { AgentWorkService } from "./service";
import { createWorkRoutes } from "./work-routes";
import { Hono } from "hono";

export function createAgentWorkRoutes(service: AgentWorkService, ep: Endpoints) {
  return new Hono()
    .get(
      "/needs-you",
      ...ep.workspace("query", ownerScopeInput, (s) => s.repositories.agentWork.listNeedsYou()),
    )
    .get("/status", ...ep.workspace("query", ownerScopeInput, service.listStatus))
    .post(
      "/requests/:id/respond",
      ...ep.workspaceParamWrite(workParams, "json", respondRequestInput, (s, { id }, input) =>
        s.repositories.agentWork.respondToRequest(id, input.response),
      ),
    )
    .post(
      "/requests/:id/approve",
      ...ep.workspaceParamWrite(workParams, "json", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.approveProposal(id),
      ),
    )
    .post(
      "/requests/:id/decline",
      ...ep.workspaceParamWrite(workParams, "json", ownerScopeInput, (s, { id }) =>
        s.repositories.agentWork.declineProposal(id),
      ),
    )
    .post(
      "/device/register",
      ...ep.installation("json", registerDeviceInput, async (s, input) => {
        await ep.publish(await s.devices.touch(input.installationId));
        return {};
      }),
    )
    .post(
      "/device/heartbeat",
      ...ep.installation("json", deviceHeartbeatInput, async (s, input) => {
        await ep.publish(await s.devices.touch(input.installationId));
        return {};
      }),
    )
    .post(
      "/device/sources",
      ...ep.deviceWrite("json", sourcesInput, (s, input) =>
        s.device.agentWork.loadSources(input.messageIds),
      ),
    )
    .post(
      "/device/requests",
      ...ep.deviceWrite("json", openRequestInput, (s, input) => {
        const { organizationId: _, installationId: __, ...request } = input;
        return s.device.agentWork.openRequest(request);
      }),
    )
    .post(
      "/device/requests/close",
      ...ep.deviceWrite("json", closeRequestInput, (s, input) =>
        s.device.agentWork.closeRequest(input.requestId, input.status),
      ),
    )
    .post(
      "/device/requests/answers",
      ...ep.device("json", requestAnswersInput, (s) => s.device.agentWork.requestAnswers()),
    )
    .get(
      "/device/requests/:id",
      ...ep.deviceParam(workParams, "query", requestAnswersInput, (s, { id }) =>
        s.device.agentWork.requestStatus(id),
      ),
    )
    .route("/", createWorkRoutes(ep))
    .route("/", createHostRoutes(service, ep));
}
