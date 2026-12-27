import type { InboxConfig } from "@substrate/contracts/inbox-zero";

import { appProviders } from "@/components/test-support";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const { InboxZeroSettings } = await import("./inbox-zero-settings");
const Providers = await appProviders();

test("failed saves retain order, enabled state, default view and revision for retry", async () => {
  const config: InboxConfig = {
    revision: 7,
    defaultView: false,
    sources: [
      { id: "first", name: "My tasks", kind: "tasks", projectId: null, enabled: true },
      { id: "second", name: "Support", kind: "channel", conversationId: "channel", enabled: true },
    ],
  };
  const save = mock(async (_config: InboxConfig) => {
    throw new Error("Conflict");
  });
  const view = render(
    <Providers>
      <InboxZeroSettings config={config} onSave={save} />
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
  } finally {
    view.unmount();
  }
});
