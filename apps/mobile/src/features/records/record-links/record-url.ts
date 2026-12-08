function webOrigin(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("The workspace web address is invalid.");
  return url.origin;
}

export function calendarRecordURL(organizationId: string, eventId: string, webURL?: string) {
  if (!webURL)
    throw new Error("Calendar opens on the web. No workspace web address is configured.");
  return `${webOrigin(webURL)}/calendar?${new URLSearchParams({ workspaceId: organizationId, eventId })}`;
}
