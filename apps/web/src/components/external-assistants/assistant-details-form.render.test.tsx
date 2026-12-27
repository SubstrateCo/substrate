import "@/components/test-support";
import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { expect, mock, test } from "bun:test";
const { fireEvent, render } = await import("@testing-library/react");
const { Textarea } = await import("@/components/ui/textarea");
await mock.module("@/components/feedback/unsaved/unsaved-changes-guard", () => ({
  UnsavedChangesGuard: () => null,
}));
await mock.module("@/components/agents/editors/instructions-field", () => ({
  InstructionsField: ({
    field,
  }: {
    field: { state: { value: string }; handleChange: (value: string) => void };
  }) => (
    <Textarea
      aria-label="Instructions"
      value={field.state.value}
      onChange={(event) => field.handleChange(event.target.value)}
    />
  ),
}));
const { AssistantDetailsForm } = await import("./assistant-details-form");
const assistant: ExternalAssistantConfiguration = {
  id: "assistant",
  organizationId: "org",
  name: "Original",
  instructions: "Original instructions",
  avatar: "avatar",
  disabledApps: [],
  enabled: true,
  kind: "external",
  label: null,
  provider: "muse",
  verifiedAt: null,
  connection: {
    kind: "key",
    connectedAt: null,
    keyPrefix: null,
    keyCreatedAt: null,
    lastSeenAt: null,
    signalUrl: "missing",
    webhook: null,
    eventSubscriptions: { active: 0, refreshBefore: null },
  },
};

test("assistant saves only the edited field after remote untouched fields refresh", () => {
  const save = mock();
  const editor = (value: ExternalAssistantConfiguration) => (
    <AssistantDetailsForm
      assistant={value}
      pending={false}
      error={null}
      onSave={save}
      onResetError={() => {}}
    />
  );
  const view = render(editor(assistant));
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Account label (optional)" }), {
      target: { value: "Work" },
    });
    const remote = { ...assistant, name: "Remote", instructions: "Remote instructions" };
    view.rerender(editor(remote));
    fireEvent.submit(view.container.querySelector("form")!);
    expect(save).toHaveBeenCalledWith({ id: assistant.id, label: "Work" });
    expect(view.getByDisplayValue("Remote instructions")).toBeDefined();
    view.rerender(editor({ ...remote, label: "Work" }));
    view.rerender(editor({ ...remote, label: "Elsewhere" }));
    expect(view.getByDisplayValue("Elsewhere")).toBeDefined();
    expect(view.queryByRole("button", { name: "Save changes" })).toBeNull();
  } finally {
    view.unmount();
  }
});

test("assistant keeps a conflicting draft and requires discard before saving over it", () => {
  const save = mock();
  const editor = (name: string) => (
    <AssistantDetailsForm
      assistant={{ ...assistant, name }}
      pending={false}
      error={null}
      onSave={save}
      onResetError={() => {}}
    />
  );
  const view = render(editor(assistant.name));
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Name" }), { target: { value: "Local" } });
    view.rerender(editor("Remote"));
    expect(view.getByDisplayValue("Local")).toBeDefined();
    fireEvent.submit(view.container.querySelector("form")!);
    expect(save).not.toHaveBeenCalled();
    expect(view.getByRole("alert").textContent).toContain("changed elsewhere");
    fireEvent.click(view.getByRole("button", { name: "Discard" }));
    expect(view.getByDisplayValue("Remote")).toBeDefined();
  } finally {
    view.unmount();
  }
});
