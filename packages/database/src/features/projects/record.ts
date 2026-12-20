import { headerAlias, headerOn } from "../../core/entities/header";
import { projects } from "./schema";

export const projectHeader = headerAlias("project_header");
export const projectHeaderOn = headerOn(projectHeader, projects);
