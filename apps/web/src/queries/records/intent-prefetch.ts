import type { QueryClient } from "@tanstack/react-query";

import { calendarEventOptions } from "../calendar/options";
import { contactOptions, companyOptions } from "../contacts/options";
import { interactionRecordOptions } from "../context/interactions";
import { recordLabelsOptions } from "../context/links";
import { dealOptions } from "../crm/options";
import { fileRecordOptions } from "../files/library";
import { taskQueryOptions } from "../tasks/options";
import { taskInspectorQueryOptions } from "../tasks/use-task-inspector";
import { navigationPrefetch } from "@/lib/navigation/intent-prefetch";

type Intent = ReturnType<ReturnType<typeof navigationPrefetch>>;

/** Resolve access and current location before warming the sheet's primary data, never its sections. */
export function recordSheetPrefetch(client: QueryClient, organizationId: string, id: string) {
  const prefetch = navigationPrefetch(client);
  const options = recordLabelsOptions(organizationId, [id]);
  const resolver = prefetch(options);
  let generation: symbol | undefined;
  let details: Intent[] = [];

  async function enter() {
    if (generation) return;
    const current = Symbol();
    generation = current;
    resolver.enter();
    if (!(await resolver.whenSettled()) || generation !== current) return;
    const record = client.getQueryData(options.queryKey)?.find((item) => item.id === id);
    if (!record) return;
    switch (record.type) {
      case "task":
        if (!record.location) return;
        details = [
          prefetch(taskInspectorQueryOptions(client, organizationId, record.location, id)),
          prefetch(taskQueryOptions(organizationId, id)),
        ];
        break;
      case "contact":
        details = [prefetch(contactOptions(organizationId, id))];
        break;
      case "company":
        details = [prefetch(companyOptions(organizationId, id))];
        break;
      case "deal":
        details = [prefetch(dealOptions(organizationId, id))];
        break;
      case "contact_interaction":
        details = [prefetch(interactionRecordOptions(organizationId, id))];
        break;
      case "calendar_event":
        details = [prefetch(calendarEventOptions(organizationId, id))];
        break;
      case "file":
      case "file_folder":
        details = [prefetch(fileRecordOptions(organizationId, id))];
        break;
      case "actor":
      case "contact_detail":
      case "conversation":
      case "interface":
      case "message":
      case "pipeline_stage":
      case "project":
      case "table":
      case "table_row":
      case "task_link":
        return;
    }
    await Promise.all(details.map((detail) => detail.continue()));
  }

  function stop(commit: boolean) {
    generation = undefined;
    for (const intent of [resolver, ...details]) {
      if (commit) intent.commit();
      else intent.leave();
    }
    details = [];
  }

  return {
    enter: () => void enter(),
    leave: () => stop(false),
    commit: () => stop(true),
    dispose: () => stop(false),
  };
}
