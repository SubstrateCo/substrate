import { headerAlias, headerOn } from "../../core/entities/header";
import type { workspaceProjects } from "./schema";

export const projectHeader = headerAlias("project_header");
export const projectHeaderOn = (projects: ReturnType<typeof workspaceProjects>) =>
  headerOn(projectHeader, projects);
