import type { DeviceConnection } from "@substrate/device-client";

/** Alternate callback handoff for clients that receive the provider redirect themselves. */
export const completeDeviceMcpOAuth = (
  connection: DeviceConnection,
  input: Parameters<DeviceConnection["client"]["mcpOAuthComplete"]>[0],
  signal?: AbortSignal,
) => connection.client.mcpOAuthComplete(input, signal);

type McpSignInConnection = Pick<
  DeviceConnection,
  "subscribe" | "subscribeEvents" | "getSnapshot" | "start" | "isClosed"
> & {
  client: Pick<DeviceConnection["client"], "mcpList">;
};

/** Wait for the device-owned callback, including a callback that completed before subscription. */
export function waitForDeviceMcpSignIn(
  connection: McpSignInConnection,
  organizationId: string,
  id: string,
  expiresAt: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const state = { checking: false, recheck: false };
    const cleanup: Array<() => void> = [];
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      for (const dispose of cleanup) dispose();
      if (error) reject(error);
      else resolve();
    }
    async function check() {
      if (settled) return;
      if (state.checking) {
        state.recheck = true;
        return;
      }
      state.checking = true;
      try {
        const views = await connection.client.mcpList({ organizationId });
        if (views.some((view) => view.connection.id === id && view.signIn === "signed-in"))
          finish();
      } catch {
        finish(
          new Error(
            "The device disconnected before sign-in finished. Try again when it is online.",
          ),
        );
      } finally {
        state.checking = false;
        if (state.recheck) {
          state.recheck = false;
          void check();
        }
      }
    }
    const onAbort = () => finish(new Error("Sign-in cancelled."));
    signal.addEventListener("abort", onAbort, { once: true });
    cleanup.push(() => signal.removeEventListener("abort", onAbort));
    cleanup.push(
      connection.subscribeEvents((event) => {
        if (
          event.organizationId === organizationId &&
          (event.type === "mcp" || event.type === "resync")
        )
          void check();
      }),
    );
    cleanup.push(
      connection.subscribe(() => {
        const status = connection.getSnapshot().status;
        if (status === "disconnected" || status === "revoked" || status === "unauthorized")
          finish(new Error("The device connection ended before sign-in finished."));
      }),
    );
    const timer = setTimeout(
      () => finish(new Error("Sign-in expired. Start again to get a new sign-in link.")),
      Math.max(0, Date.parse(expiresAt) - Date.now()),
    );
    cleanup.push(() => clearTimeout(timer));
    if (signal.aborted || connection.isClosed) onAbort();
    else {
      connection.start();
      void check();
    }
  });
}
