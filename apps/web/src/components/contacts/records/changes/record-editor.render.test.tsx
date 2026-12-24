import "@/components/test-support";
import { useState } from "react";

import { appProviders } from "@/components/test-support";
import { expect, mock, test } from "bun:test";

const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
let retired: string | undefined;
await mock.module("@/queries/objects/availability", () => ({
  useFieldAvailability: () => ({
    status: "ready",
    supports: (id: string, operation: string) =>
      id !== retired || (id === "notes" && operation === "read"),
  }),
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org" }),
}));
const requests = await import("@/api/contacts/requests");
const writeCompany = mock(async (_input: Parameters<typeof requests.mutateCompany>[0]) => ({
  entityId: "company",
}));
const writeContact = mock(async (_input: Parameters<typeof requests.mutateContact>[0]) => ({
  entityId: "contact",
}));
await mock.module("@/api/contacts/requests", () => ({
  ...requests,
  mutateCompany: writeCompany,
  mutateContact: writeContact,
}));
const { RecordEditor } = await import("./record-editor");
const Providers = await appProviders();

test("read-only notes hide the control and stay out of the message draft", async () => {
  retired = "notes";
  const confirm = mock();
  const view = render(
    <Providers>
      <RecordEditor kind="contacts" onClose={mock()} onCreate={confirm} />
    </Providers>,
  );
  try {
    expect(view.queryByRole("textbox", { name: "Notes" })).toBeNull();
    fireEvent.change(view.getByRole("textbox", { name: "Name" }), { target: { value: "Ada" } });
    fireEvent.click(view.getByRole("button", { name: "Create contact" }));
    await waitFor(() =>
      expect(confirm.mock.calls[0]?.[0]).toEqual({
        action: "createContact",
        organizationId: "org",
        displayName: "Ada",
      }),
    );
  } finally {
    retired = undefined;
    view.unmount();
  }
});

test.each(["Website", "Domain", "Summary"])(
  "creating a company omits retired %s",
  async (label) => {
    retired = label.toLowerCase();
    const confirm = mock();
    const view = render(
      <Providers>
        <RecordEditor kind="companies" onClose={mock()} onCreate={confirm} />
      </Providers>,
    );
    try {
      expect(view.queryByRole("textbox", { name: label })).toBeNull();
      fireEvent.change(view.getByRole("textbox", { name: "Name" }), { target: { value: "Acme" } });
      fireEvent.click(view.getByRole("button", { name: "Create company" }));
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(confirm.mock.calls[0]?.[0]).toEqual({
        action: "createCompany",
        organizationId: "org",
        name: "Acme",
        requestId: expect.any(String),
      });
    } finally {
      retired = undefined;
      view.unmount();
    }
  },
);

test("retiring a website during editing drops the draft URL and keeps the rename", async () => {
  writeCompany.mockClear();
  const close = mock();
  const editor = () => (
    <Providers>
      <RecordEditor
        kind="companies"
        record={{ entityId: "company", name: "Acme", website: null, domain: null, summary: "" }}
        onClose={close}
      />
    </Providers>
  );
  const view = render(editor());
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Website" }), {
      target: { value: "invalid" },
    });
    retired = "website";
    view.rerender(editor());
    expect(view.queryByRole("textbox", { name: "Website" })).toBeNull();
    fireEvent.change(view.getByRole("textbox", { name: "Name" }), { target: { value: "Launch" } });
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(writeCompany.mock.calls[0]?.[0].data).toEqual({
      action: "updateCompany",
      organizationId: "org",
      entityId: "company",
      name: "Launch",
    });
  } finally {
    retired = undefined;
    writeCompany.mockClear();
    view.unmount();
  }
});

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
    expect(writeContact.mock.calls[0]?.[0]).toEqual({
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

test("company edits send explicit clears without replaying untouched values after refresh", async () => {
  const record = {
    entityId: "company",
    name: "Acme",
    website: "https://acme.test",
    domain: "acme.test",
    summary: "Original",
  };
  const close = mock();
  const editor = (name: string) => (
    <Providers>
      <RecordEditor kind="companies" record={{ ...record, name }} onClose={close} />
    </Providers>
  );
  const view = render(editor("Acme"));
  try {
    for (const name of ["Website", "Summary"])
      fireEvent.change(view.getByRole("textbox", { name }), { target: { value: "" } });
    view.rerender(editor("Remote rename"));
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(writeCompany.mock.calls[0]?.[0].data).toEqual({
      action: "updateCompany",
      entityId: "company",
      organizationId: "org",
      website: null,
      summary: "",
    });
  } finally {
    view.unmount();
  }
});

test("saving unchanged contact text closes without trimming stored notes or writing", async () => {
  writeContact.mockClear();
  function Editor() {
    const [open, setOpen] = useState(true);
    return open ? (
      <RecordEditor
        kind="contacts"
        record={{ entityId: "contact", displayName: "Ada", notes: "  Keep formatting  " }}
        onClose={() => setOpen(false)}
      />
    ) : null;
  }
  const view = render(
    <Providers>
      <Editor />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
    expect(writeContact).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
