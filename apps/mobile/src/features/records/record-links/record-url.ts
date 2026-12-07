import type { RecordTarget } from "@/lib/navigation";

function webOrigin(value: string) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("The workspace web address is invalid.");
  return url.origin;
}

/** The web page that opens a record, with the same fields the web app's own links use. */
function recordPage(record: RecordTarget): [path: string, params: Record<string, string>] {
  switch (record.kind) {
    case "company":
      return ["contacts", { section: "companies", recordId: record.id }];
    case "contact":
      return ["contacts", { section: "people", recordId: record.id }];
    case "deal":
      return ["crm", { section: "deals", recordId: record.id }];
    case "interaction":
      return ["interactions", { recordId: record.id }];
    case "task":
      return [
        "tasks",
        { taskId: record.id, ...(record.projectId && { projectId: record.projectId }) },
      ];
    case "project":
      return ["tasks", { projectId: record.id }];
    case "table":
      return ["tables", { tableId: record.id }];
    case "table_row":
      return ["tables", { rowId: record.id, ...(record.location && { tableId: record.location }) }];
    case "calendar_event":
      return ["calendar", { eventId: record.id }];
    case "interface":
      return ["interfaces", { interfaceId: record.id }];
    case "file":
      return ["files", { record: record.id }];
    case "file_folder":
      return ["files", { folderId: record.id }];
  }
}

export function recordURL(organizationId: string, record: RecordTarget, webURL?: string) {
  const [path, fields] = recordPage(record);
  const params = new URLSearchParams({ workspaceId: organizationId, ...fields });
  const base = webURL ? `${webOrigin(webURL)}/` : "substrate-mobile://";
  return `${base}${path}?${params}`;
}

export function calendarRecordURL(organizationId: string, eventId: string, webURL?: string) {
  if (!webURL)
    throw new Error("Calendar opens on the web. No workspace web address is configured.");
  return `${webOrigin(webURL)}/calendar?${new URLSearchParams({ workspaceId: organizationId, eventId })}`;
}
