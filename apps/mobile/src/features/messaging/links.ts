/**
 * The web link to a conversation or one of its messages, the same link the web app copies. Without
 * a configured web address it falls back to the app's own scheme, which opens only in the app.
 */
export function messageURL(
  organizationId: string,
  conversationId: string,
  messageId?: string,
  webURL: string | undefined = process.env.EXPO_PUBLIC_WEB_URL,
) {
  const params = new URLSearchParams({ workspaceId: organizationId, conversationId });
  if (messageId) params.set("messageId", messageId);
  if (!webURL) return `substrate-mobile://messages?${params}`;
  const url = new URL(webURL);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("The workspace web address is invalid.");
  return `${url.origin}/messages?${params}`;
}
