import { useState } from "react";

import { createDraftStore } from "./draft-store";
import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, test } from "bun:test";

const { Composer } = await import("./composer-view");
const { ComposerDrafts, ComposerDraftReferences } = await import("./composer-draft-context");
const { createSavedDraftSession } = await import("./saved-draft-session");
const { Button } = await import("@/components/ui/button");
const Providers = await appProviders();
const person = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "person" as const,
  label: "E2E sender 0",
};

test("sending keeps the editor available and completion preserves a newer draft", async () => {
  const drafts = createDraftStore();
  drafts.set("message", "First message");
  const references = new Map<string, (typeof person)[]>();
  let complete: (() => void) | undefined;
  const content = (pending: boolean) => (
    <Providers>
      <ComposerDrafts value={drafts}>
        <ComposerDraftReferences value={references}>
          <Composer
            draftKey="message"
            conversationId="conversation"
            label="Message"
            pending={pending}
            onSend={(_body, onSuccess) => {
              complete = onSuccess;
            }}
          />
        </ComposerDraftReferences>
      </ComposerDrafts>
    </Providers>
  );
  const view = render(content(false));
  try {
    fireEvent.click(view.getByRole("button", { name: "Send" }));
    expect(complete).toBeDefined();
    view.rerender(content(true));
    expect(view.getByRole("textbox").getAttribute("contenteditable")).toBe("true");
    await act(async () => {
      drafts.set("message", "Next message");
      complete?.();
    });
    view.rerender(content(false));
    expect(drafts.get("message")).toBe("Next message");
    expect(view.getByRole("textbox").textContent).toBe("Next message");
  } finally {
    view.unmount();
    await act(async () => {});
  }
});

test("edit-message drafts show newly selected authorized reference labels", async () => {
  let submitted = "";
  function EditDraft() {
    const [drafts] = useState(() => {
      const store = createDraftStore();
      store.set("edit", "original message");
      return store;
    });
    const [references] = useState(() => new Map<string, (typeof person)[]>());
    return (
      <ComposerDrafts value={drafts}>
        <ComposerDraftReferences value={references}>
          <Button
            onClick={() => {
              references.set("edit", [person]);
              drafts.set("edit", `@[person:${person.id}] updated message`);
            }}
          >
            Select person
          </Button>
          <Composer
            draftKey="edit"
            conversationId="conversation"
            label="Edit message"
            edit={{ original: "original message", onCancel: () => {} }}
            onSend={(body) => {
              submitted = body;
            }}
          />
        </ComposerDraftReferences>
      </ComposerDrafts>
    );
  }
  const view = render(
    <Providers>
      <EditDraft />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Select person" }));
    await waitFor(() =>
      expect(view.getByRole("textbox", { name: "Edit message" }).textContent).toBe(
        `${person.label} updated message`,
      ),
    );
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    expect(submitted).toBe(`@[person:${person.id}] updated message`);
  } finally {
    view.unmount();
    await act(async () => {});
  }
});

test("authorized reference labels stay reactive while editing and navigating drafts", async () => {
  const saved = createSavedDraftSession(null);
  const draftKey = "org:conversation:channel";
  const content = (destination: string) => (
    <Providers>
      <ComposerDrafts value={saved.drafts}>
        <ComposerDraftReferences value={saved.references}>
          <Composer
            key={destination}
            draftKey={destination}
            conversationId="conversation"
            label="Message"
            onSend={() => {}}
          />
        </ComposerDraftReferences>
      </ComposerDrafts>
    </Providers>
  );
  const view = render(content(draftKey));
  try {
    await act(async () => {
      saved.references.set(draftKey, [person]);
      saved.drafts.set(draftKey, `@[person:${person.id}] channel draft`);
    });
    await waitFor(() => expect(view.getByRole("textbox").textContent).toContain(person.label));
    view.rerender(content("org:other:channel"));
    view.rerender(content(draftKey));
    await waitFor(() => expect(view.getByRole("textbox").textContent).toContain(person.label));
    await act(async () => saved.keep(() => false));
    await waitFor(() => expect(view.getByRole("textbox").textContent).toBe(""));
    await act(async () => {
      saved.drafts.set(draftKey, `@[person:${person.id}]`);
    });
    await waitFor(() =>
      expect(view.getByRole("textbox").textContent).toBe("Unavailable reference"),
    );
  } finally {
    view.unmount();
    await act(async () => {});
  }
});

test("disk recovery never restores stale reference labels alongside draft tokens", async () => {
  const draftKey = "org:conversation:channel";
  const saved = createSavedDraftSession(
    { userId: "alice", organizationId: "org" },
    {
      load: async () => [
        {
          key: draftKey,
          text: `@[person:${person.id}] channel draft`,
          references: [person],
        },
      ],
      save: async () => {},
      remove: async () => {},
    },
  );
  await saved.restore(async () => true);
  const view = render(
    <Providers>
      <ComposerDrafts value={saved.drafts}>
        <ComposerDraftReferences value={saved.references}>
          <Composer
            draftKey={draftKey}
            conversationId="conversation"
            label="Message"
            onSend={() => {}}
          />
        </ComposerDraftReferences>
      </ComposerDrafts>
    </Providers>,
  );
  try {
    await waitFor(() =>
      expect(view.getByRole("textbox").textContent).toBe("Unavailable reference channel draft"),
    );
    expect(saved.drafts.get(draftKey)).toBe(`@[person:${person.id}] channel draft`);
  } finally {
    view.unmount();
    await act(async () => {});
  }
});
