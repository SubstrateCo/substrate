import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { InterfaceCall } from "@substrate/contracts/interfaces/calls";
import type { InterfacesWrite } from "@substrate/contracts/interfaces/definition";

import { api } from "../client";
import { z } from "zod";

/** The detail is parsed here: its definition is recursive JSON that the typed client cannot infer. */
const interfaceResponse = z.object({ interface: mcpTools.create_interface.output });
export type InterfaceResponse = z.output<typeof interfaceResponse>;
export type InterfaceDetail = InterfaceResponse["interface"];

export const listInterfaces = ({ data, signal }: ApiInput<{ organizationId: string }>) =>
  readResult(api.interfaces.$get({ query: data }, { init: { signal } }));
export const getInterface = async ({
  data,
  signal,
}: ApiInput<{ organizationId: string; interfaceId: string }>) =>
  interfaceResponse.parse(
    await readResult(api.interfaces.interface.$get({ query: data }, { init: { signal } })),
  );
/** The people an owner can share an interface with. */
export const getInterfacePeople = ({
  data,
  signal,
}: ApiInput<{ organizationId: string; interfaceId: string }>) =>
  readResult(api.interfaces.people.$get({ query: data }, { init: { signal } }));
export const mutateInterfaces = ({ data, signal }: ApiInput<InterfacesWrite>) =>
  readResult(api.interfaces.mutations.$post({ json: data }, { init: { signal } }));
export const callInterfaceTool = ({ data, signal }: ApiInput<InterfaceCall>) =>
  readResult(api.interfaces.calls.$post({ json: data }, { init: { signal } }));
