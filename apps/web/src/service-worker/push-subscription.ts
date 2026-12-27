export async function replacePushSubscription(
  apiFetch: (path: string, init: RequestInit) => Promise<Response>,
  previous: string | undefined,
  next: Pick<PushSubscription, "endpoint" | "toJSON">,
) {
  async function send(method: "PUT" | "DELETE", body: PushSubscriptionJSON) {
    const response = await apiFetch("/api/v1/notifications/push/subscription", {
      method,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Push subscription ${method} failed (${response.status})`);
  }

  // On failure, syncPush can save the browser's changed subscription on the next app start.
  await send("PUT", next.toJSON());
  if (previous && previous !== next.endpoint) await send("DELETE", { endpoint: previous });
}
