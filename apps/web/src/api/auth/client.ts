import { ac, roles } from "@substrate/contracts/auth/permissions";

import "@/lib/desktop/bridges";
import { desktop } from "@/lib/desktop/identity";
import { electronProxyClient } from "@better-auth/electron/proxy";
import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  disableDefaultFetchPlugins: true,
  plugins: [organizationClient({ ac, roles }), electronProxyClient({ protocol: desktop.scheme })],
});
