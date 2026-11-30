import { headerAlias, headerOn } from "../../core/entities/header";
import { projects } from "./schema";
import { getTableColumns } from "drizzle-orm";

export const projectHeader = headerAlias("project_header");
export const projectHeaderOn = headerOn(projectHeader, projects);

/** A project with its header fields under their API names. Join `projectHeader` to read it. */
export const projectRecord = {
  ...getTableColumns(projects),
  name: projectHeader.title,
  archivedAt: projectHeader.archivedAt,
  archivedByActorEntityId: projectHeader.archivedByActorEntityId,
};
