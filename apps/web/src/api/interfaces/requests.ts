import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import { z } from "zod";

/** The detail is parsed here: its definition is recursive JSON that the typed client cannot infer. */
const detail = mcpTools.create_interface.output;
const interfaceResponse = z.object({
  interface: detail.extend({
    members: z.array(detail.shape.members.element.extend({ isLastActiveOwner: z.boolean() })),
  }),
});
type InterfaceResponse = z.output<typeof interfaceResponse>;
export type InterfaceDetail = InterfaceResponse["interface"];

export const listInterfaces = get(api.interfaces.$get);
export const getInterface = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string; interfaceId: string }>) =>
  interfaceResponse.parse(
    await readResult(api.interfaces.interface.$get({ query: data }, { init: { signal } })),
  );
/** The people an owner can share an interface with. */
export const getInterfacePeople = get(api.interfaces.people.$get);
export const mutateInterfaces = jsonRequest(api.interfaces.mutations.$post);
export const callInterfaceTool = jsonRequest(api.interfaces.calls.$post);
