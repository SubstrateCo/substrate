import type { AcpClientRequest } from "../driver.ts";
import { elicitationRequest } from "../requests/elicitation-request.ts";
import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { z } from "zod";

/**
 * The host answers with an ACP elicitation response: accept with content, decline or cancel.
 * v2 accepts any JSON value in accepted content (ElicitationContentValue, types.gen.d.ts:7741).
 * Exactly one of sessionId (ElicitationSessionScope :1146) or requestId
 * (ElicitationRequestScope :1163).
 */
export function elicitationRequestV2(
  request: CreateElicitationRequest,
): AcpClientRequest<CreateElicitationResponse> {
  return elicitationRequest(request, z.json());
}
