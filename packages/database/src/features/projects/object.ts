import type { ProjectAudience } from "@substrate/contracts/tasks/project-access";

import { fieldActive } from "../../core/objects/availability";
import { defineObject } from "../../core/objects/definition";
import { objectProjection } from "../../core/objects/projection";
import { fieldCodec, nullableCodec } from "../../core/objects/scalars";
import { requiredText } from "../../core/validation";
import { projectHeader } from "./record";
import { workspaceProjects } from "./schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

export function projectObject(organizationId: string) {
  const projects = workspaceProjects(organizationId);
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: "project" },
    revision: 1,
    primaryFieldId: "name",
    fields: {
      name: {
        owner: "projects",
        label: "Name",
        type: "text",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => {
          return requiredText(z.string().parse(value), 200);
        }),
        binding: {
          key: "project.name",
          events: "scalar",
          partition: "header",
          select: projectHeader.title,
          read: (row) => row.name,
        },
        title: (value: string) => value,
      },
      description: {
        owner: "projects",
        label: "Description",
        type: "text",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => z.string().parse(value)),
        binding: {
          key: "project.description",
          events: "scalar",
          partition: "project",
          select: projects.description,
          read: (row) => row.description,
        },
      },
      archivedByActorEntityId: {
        owner: "projects",
        label: "Archived by",
        type: "record",
        cardinality: "one",
        reference: { target: { type: "entities", types: ["actor"] }, inverse: "archivedProject" },
        operations: ["read"],
        protected: true,
        codec: nullableCodec(fieldCodec((value) => z.uuid().parse(value))),
        binding: {
          key: "project.archivedBy",
          partition: "native",
          select: projectHeader.archivedByActorEntityId,
          read: (row) => row.archivedByActorEntityId,
        },
      },
    },
  });
}

/** Public project fields only. Join `projectHeader` to read them. */
export function projectProjection(organizationId: string) {
  const projects = workspaceProjects(organizationId);
  return {
    entityId: projects.entityId,
    organizationId: projects.organizationId,
    entityType: projects.entityType,
    audience: sql<ProjectAudience>`CASE ${projectHeader.workspaceLevel}
      WHEN 'view' THEN 'workspace_view' WHEN 'edit' THEN 'workspace_edit' ELSE 'private' END`,
    image: projects.image,
    taskLabels: projects.taskLabels,
    description: sql<string>`case when ${fieldActive(organizationId, "project", "description")} then ${projects.description} else '' end`,
    ...objectProjection(projectObject(organizationId), ["name", "archivedByActorEntityId"]),
    archivedAt: projectHeader.archivedAt,
  };
}
