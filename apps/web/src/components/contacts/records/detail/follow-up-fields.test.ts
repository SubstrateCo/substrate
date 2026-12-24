import { followUpFields } from "./follow-up-fields";
import { expect, test } from "bun:test";

test("follow-ups omit unavailable defaults and refuse to drop a draft when a field retires", () => {
  const draft = {
    title: " Call ",
    projectId: "project",
    consent: true,
    dueDate: "",
    description: "",
  };
  const titleOnly = (id: string) => id === "title";
  const required = {
    title: "Call",
    projectEntityId: "project",
    consentToTaskAudience: true,
  } as const;
  expect(followUpFields(draft, titleOnly)).toEqual(required);
  expect(followUpFields(draft, () => true)).toEqual({
    ...required,
    dueDate: null,
    description: "",
  });
  for (const edit of [{ dueDate: "2026-12-01" }, { description: "Note" }]) {
    const edited = { ...draft, ...edit };
    expect(followUpFields(edited, titleOnly)).toBeUndefined();
    expect(followUpFields(edited, () => true)).toMatchObject(edit);
  }
});
