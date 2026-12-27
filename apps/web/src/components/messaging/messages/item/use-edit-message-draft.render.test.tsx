import type { MessagePageContext } from "@/api/context/links";
import type { MessageContextState } from "@/components/references/use-message-references";
import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";

const { useEditMessageDraft } = await import("./use-edit-message-draft");
const { ComposerDrafts, ComposerDraftReferences } =
  await import("@/components/messaging/composer/composer-draft-context");
const { Composer } = await import("@/components/messaging/composer/composer-view");
const Providers = await appProviders({ scope: { userId: "alice", organizationId: "org" } });
const person = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "person" as const,
  label: "Ada",
};
const selected = {
  id: "22222222-2222-4222-8222-222222222222",
  kind: "person" as const,
  label: "Grace",
};
const body = `@[person:${person.id}] original`;
const data = (name = person.label): MessagePageContext => ({
  messageId: "message",
  messaging: [],
  links: [],
  people: [{ id: person.id, name }],
  agents: [],
});
const context = (overrides: Partial<MessageContextState> = {}): MessageContextState => ({
  loading: false,
  error: null,
  onRetry: () => {},
  ...overrides,
});

function harness(initial: MessageContextState) {
  let session: ReturnType<typeof useEditMessageDraft>;
  let submitted = "";
  function Edit({ value }: { value: MessageContextState }) {
    session = useEditMessageDraft(body, value);
    return (
      <ComposerDrafts value={session.drafts}>
        <ComposerDraftReferences value={session.references}>
          <Composer
            draftKey="edit"
            conversationId="conversation"
            label="Edit message"
            edit={{ original: body, onCancel: () => {} }}
            onSend={(next) => {
              submitted = next;
            }}
          />
        </ComposerDraftReferences>
      </ComposerDrafts>
    );
  }
  const content = (value: MessageContextState) => (
    <Providers>
      <Edit value={value} />
    </Providers>
  );
  const view = render(content(initial));
  return {
    view,
    update: (value: MessageContextState) => view.rerender(content(value)),
    session: () => session,
    submitted: () => submitted,
    text: () => view.getByRole("textbox", { name: "Edit message" }).textContent,
  };
}

test("editing before context loads resolves later labels without losing tokens or new selections", async () => {
  const h = harness(context({ loading: true }));
  try {
    await waitFor(() => expect(h.text()).toBe("Unavailable reference original"));
    await act(async () => {
      h.session().references.set("edit", [selected]);
      h.session().drafts.set("edit", `${body} @[person:${selected.id}]`);
    });
    h.update(context({ data: data() }));
    await waitFor(() => expect(h.text()).toBe("Ada original Grace"));
    h.update(context({ data: data("Renamed") }));
    await waitFor(() => expect(h.text()).toBe("Renamed original Grace"));
    h.update(context({ error: new Error("Offline") }));
    expect(h.text()).toBe("Renamed original Grace");
    h.update(context({ loading: true }));
    expect(h.text()).toBe("Renamed original Grace");
    h.update(context());
    await waitFor(() => expect(h.text()).toBe("Unavailable reference original Grace"));
    fireEvent.click(h.view.getByRole("button", { name: "Save" }));
    expect(h.submitted()).toBe(`${body} @[person:${selected.id}]`);
  } finally {
    h.view.unmount();
    await act(async () => {});
  }
});

test("editing drops revoked context labels and denial overrides cached data and selected labels", async () => {
  const cached = data();
  const h = harness(context({ data: cached }));
  try {
    await waitFor(() => expect(h.text()).toBe("Ada original"));
    await act(async () => {
      h.session().references.set("edit", [person, selected]);
      h.session().drafts.set("edit", `${body} @[person:${selected.id}]`);
    });
    h.update(context({ data: { ...cached, people: [] } }));
    await waitFor(() => expect(h.text()).toBe("Unavailable reference original Grace"));
    h.update(context({ data: cached, error: Object.assign(new Error("Denied"), { status: 403 }) }));
    await waitFor(() =>
      expect(h.text()).toBe("Unavailable reference original Unavailable reference"),
    );
    expect(h.session().drafts.get("edit")).toBe(`${body} @[person:${selected.id}]`);
    h.update(context({ data: data("Allowed again") }));
    await waitFor(() => expect(h.text()).toBe("Allowed again original Unavailable reference"));
  } finally {
    h.view.unmount();
    await act(async () => {});
  }
});
