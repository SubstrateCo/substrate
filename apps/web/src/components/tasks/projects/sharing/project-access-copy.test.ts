import { projectAccessCopy } from "./project-access-copy";
import { expect, test } from "bun:test";

test("removing direct access explains which project access remains through membership", () => {
  const privateProject = projectAccessCopy({ name: "Launch", audience: "private" });
  expect(privateProject.effect("Sam", null)).toContain("Their agents also lose access");
  const viewed = projectAccessCopy({ name: "Launch", audience: "workspace_view" });
  expect(viewed.description).toContain("current and future workspace members can view");
  expect(viewed.effect("Sam", null)).toContain("Workspace members keep view access");
  const edited = projectAccessCopy({ name: "Launch", audience: "workspace_edit" });
  expect(edited.description).toContain("current and future workspace members can edit");
  for (const change of [null, "view", "comment"] as const) {
    expect(edited.effect("Sam", change)).toContain(
      "Workspace members keep edit access and can delete tasks",
    );
  }
});

test("archived projects explain the editor restriction even when everyone has edit access", () => {
  const access = projectAccessCopy({
    name: "Launch",
    audience: "workspace_edit",
    archivedAt: "2026-01-01T00:00:00Z",
  });
  expect(access.description).toContain("read-only while archived");
  expect(access.description).not.toContain("delete tasks");
});
