export type ShareSelection = { organizationId?: string; conversationId?: string };

/** Workspace switching reloads the document. Carry only destination IDs, never the shared body. */
export function shareDestinationURL(
  draftId: string,
  selection: ShareSelection & { organizationId: string },
) {
  const search = new URLSearchParams();
  if (selection.organizationId) search.set("workspaceId", selection.organizationId);
  if (selection.conversationId) search.set("conversationId", selection.conversationId);
  return `/share/${encodeURIComponent(draftId)}${search.size ? `?${search}` : ""}`;
}
