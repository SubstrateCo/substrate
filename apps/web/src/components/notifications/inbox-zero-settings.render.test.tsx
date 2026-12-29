import type { InboxConfig } from "@substrate/contracts/inbox-zero";

import { useMutation } from "@tanstack/react-query";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("./inbox-zero-settings-pickers", () => ({
  InboxProjectPicker: () => null,
  InboxChannelPicker: () => null,
}));

const { InboxZeroSettings } = await import("./inbox-zero-settings");
const Providers = await appProviders();

const config: InboxConfig = {
  revision: 7,
  defaultView: false,
  sources: [
    { id: "first", name: "My tasks", kind: "tasks", projectId: null, enabled: true },
    { id: "second", name: "Support", kind: "channel", conversationId: "channel", enabled: true },
  ],
};

function Settings({ save }: { save: (config: InboxConfig) => Promise<InboxConfig> }) {
  const configure = useMutation({ mutationFn: save });
  return <InboxZeroSettings config={config} configure={configure} />;
}

test("failed saves retain order, enabled state, default view and revision for retry", async () => {
  const save = mock(async (_config: InboxConfig) => {
    throw new Error("Conflict");
  });
  const view = render(
    <Providers>
      <Settings save={save} />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Configure Inbox Zero" }));
    fireEvent.click(await view.findByRole("button", { name: "Move Support up" }));
    fireEvent.click(view.getByRole("switch", { name: "Enable Support" }));
    fireEvent.click(view.getByRole("switch", { name: "Open Inbox Zero by default" }));
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await view.findByText(
      "Couldn’t save Inbox Zero settings. Your changes are still here. Try again.",
    );
    expect(save.mock.calls[0]?.[0]).toEqual({
      revision: 7,
      defaultView: true,
      sources: [{ ...config.sources[1]!, enabled: false }, config.sources[0]!],
    });
    expect(view.getByRole("switch", { name: "Enable Support" }).getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(config.sources.map((source) => source.name)).toEqual(["My tasks", "Support"]);
    fireEvent.click(view.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1]?.[0]).toEqual(save.mock.calls[0]?.[0]);
    await view.findByText(
      "Couldn’t save Inbox Zero settings. Your changes are still here. Try again.",
    );
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await view.findByRole("button", { name: "Discard changes" }));
    await waitFor(() =>
      expect(view.queryByRole("dialog", { name: "Configure Inbox Zero" })).toBeNull(),
    );
    fireEvent.click(view.getByRole("button", { name: "Configure Inbox Zero" }));
    await view.findByRole("dialog", { name: "Configure Inbox Zero" });
    expect(
      view.queryByText(
        "Couldn’t save Inbox Zero settings. Your changes are still here. Try again.",
      ),
    ).toBeNull();
    expect(
      view.getByRole("switch", { name: "Open Inbox Zero by default" }).getAttribute("aria-checked"),
    ).toBe("false");
  } finally {
    view.unmount();
  }
});

test("saving blocks duplicate submits and close before mutation state renders, then closes on success", async () => {
  const result = Promise.withResolvers<InboxConfig>();
  const save = mock((_config: InboxConfig) => result.promise);
  const view = render(
    <Providers>
      <Settings save={save} />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Configure Inbox Zero" }));
    fireEvent.click(await view.findByRole("switch", { name: "Open Inbox Zero by default" }));
    const form = view.getByRole("button", { name: "Save" }).closest("form")!;
    const cancel = view.getByRole("button", { name: "Cancel" });
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
      fireEvent.click(cancel);
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(view.queryByRole("dialog", { name: "Discard changes?" })).toBeNull();
    expect(view.getByRole("dialog", { name: "Configure Inbox Zero" })).not.toBeNull();
    await waitFor(() => expect(cancel.hasAttribute("disabled")).toBe(true));
    await act(async () => result.resolve({ ...config, defaultView: true }));
    await waitFor(() =>
      expect(view.queryByRole("dialog", { name: "Configure Inbox Zero" })).toBeNull(),
    );
  } finally {
    result.resolve(config);
    view.unmount();
  }
});

test("source validation stays local and does not save the configuration", async () => {
  const save = mock(async (draft: InboxConfig) => draft);
  const view = render(
    <Providers>
      <Settings save={save} />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Configure Inbox Zero" }));
    fireEvent.click(await view.findByRole("button", { name: "New source" }));
    fireEvent.click(view.getByRole("button", { name: "Create source" }));
    expect(await view.findByText("Enter a source name.")).not.toBeNull();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    await view.findByRole("dialog", { name: "Configure Inbox Zero" });
    expect(view.queryByText("Enter a source name.")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  } finally {
    view.unmount();
  }
});
