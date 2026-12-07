import type {
  connectionActionInput,
  connectionDisconnectInput,
  connectionInviteInput,
} from "@substrate/contracts/connections";
import { readResult, type ApiInput } from "@substrate/contracts/http-result";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "@/api/client";
import type { z } from "zod";

export const listConnections = ({ data, signal }: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(api.connections.$get({ query: data }, { init: { signal } }));
export type Connections = Awaited<ReturnType<typeof listConnections>>;
export const inviteConnection = ({ data }: ApiInput<z.input<typeof connectionInviteInput>>) =>
  readResult(api.connections.invite.$post({ json: data }));
export const revokeConnection = ({ data }: ApiInput<z.input<typeof connectionActionInput>>) =>
  readResult(api.connections.revoke.$post({ json: data }));
export const disconnectConnection = ({
  data,
}: ApiInput<z.input<typeof connectionDisconnectInput>>) =>
  readResult(api.connections.disconnect.$post({ json: data }));
