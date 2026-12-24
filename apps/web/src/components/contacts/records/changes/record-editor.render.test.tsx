import "@/components/test-support";
import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const requests = await import("@/api/contacts/requests");
const writeContact = mock(async (_input: Parameters<typeof requests.mutateContact>[0]) => ({
  entityId: "contact",
}));
await mock.module("@/api/contacts/requests", () => ({
  ...requests,
  mutateContact: writeContact,
}));
const { RecordEditor } = await import("./record-editor");
const Providers = await appProviders();

test("creating from a message returns a draft without saving or closing before consent", async () => {
  writeContact.mockClear();
  const confirm = mock();
  const close = mock();
  const view = render(
    <Providers>
      <RecordEditor kind="contacts" onClose={close} onCreate={confirm} />
    </Providers>,
  );
  try {
    await act(async () => {
      fireEvent.change(view.getByRole("textbox", { name: "Name" }), {
        target: { value: "Ada" },
      });
    });
    fireEvent.click(view.getByRole("button", { name: "Create contact" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0]?.[0]).toMatchObject({
      action: "createContact",
      organizationId: "org",
      displayName: "Ada",
    });
    expect(writeContact).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});

test("a rename omits unchanged notes and closes only after success", async () => {
  writeContact.mockClear();
  const response = Promise.withResolvers<{ entityId: string }>();
  writeContact.mockImplementationOnce(() => response.promise);
  const close = mock();
  const view = render(
    <Providers>
      <RecordEditor
        kind="contacts"
        record={{ entityId: "contact", displayName: "Ada", notes: "Morning calls" }}
        onClose={close}
      />
    </Providers>,
  );
  try {
    await act(async () => {
      fireEvent.change(view.getByRole("textbox", { name: "Name" }), {
        target: { value: "Ada Lovelace" },
      });
    });
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writeContact).toHaveBeenCalledTimes(1));
    expect(close).not.toHaveBeenCalled();
    await act(async () => {
      response.resolve({ entityId: "contact" });
      await response.promise;
    });
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(writeContact.mock.calls[0]?.[0]).toMatchObject({
      data: {
        action: "updateContact",
        entityId: "contact",
        organizationId: "org",
        displayName: "Ada Lovelace",
      },
    });
    expect(writeContact.mock.calls[0]?.[0]).not.toHaveProperty("data.notes");
  } finally {
    view.unmount();
  }
});
