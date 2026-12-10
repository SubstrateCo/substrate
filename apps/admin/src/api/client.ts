import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import type { AppType } from "@substrate/server/api";

import { hc } from "hono/client";

const client = hc<AppType>("/", {
  headers: { [apiProtocolHeader]: String(apiProtocol) },
  init: { credentials: "same-origin", cache: "no-store" },
});

export const api = client.api.v1;
