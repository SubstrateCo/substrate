type Location = {
  pathname: string;
  search: {
    workspaceId?: string;
    conversationId?: string;
    messageId?: string;
    turnId?: string;
    projectId?: string;
    agentId?: string;
    assistantId?: string;
    section?: string;
    attentionId?: string;
  };
};

/** Only drill-in navigation within the same workspace gets a phone slide. */
export function mobileNavigationTypes(from: Location | undefined, to: Location): string[] | false {
  if (!from || from.pathname !== to.pathname || from.search.workspaceId !== to.search.workspaceId)
    return false;
  const previous = from.search;
  const next = to.search;
  if (to.pathname === "/agents") {
    const wasOpen = !!(
      previous.agentId ||
      previous.assistantId ||
      previous.section ||
      previous.attentionId
    );
    const open = !!(next.agentId || next.assistantId || next.section || next.attentionId);
    if (wasOpen !== open) return [open ? "mobile-forward" : "mobile-back"];
  }
  if (to.pathname === "/messages") {
    if (previous.turnId !== next.turnId) return false;
    if (previous.conversationId !== next.conversationId)
      return [next.conversationId ? "mobile-forward" : "mobile-back"];
    if (previous.messageId !== next.messageId && next.conversationId)
      return [next.messageId ? "mobile-forward" : "mobile-back"];
  }
  if (to.pathname.replace(/\/$/, "") === "/tasks" && previous.projectId !== next.projectId)
    return [next.projectId ? "mobile-forward" : "mobile-back"];
  return false;
}
