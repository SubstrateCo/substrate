import type { DesktopReleaseNotes } from "@substrate/contracts/desktop/updates-ipc";

import { act } from "react";

import { appProviders } from "@/components/test-support";
import { preferences } from "@/lib/device-preferences";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { DesktopReleaseNotes: ReleaseNotes } = await import("./release-notes");

afterEach(() => {
  cleanup();
  preferences.releaseNotesVersion.write(null);
  preferences.releaseNotesEnabled.write(true);
  Reflect.deleteProperty(window, "substrateUpdates");
});

async function setup(notes: DesktopReleaseNotes | Error | null, previous: string | null = null) {
  preferences.releaseNotesVersion.write(previous);
  const getReleaseNotes = mock(async () => {
    if (notes instanceof Error) throw notes;
    return notes;
  });
  Object.defineProperty(window, "substrateUpdates", {
    configurable: true,
    value: {
      get: async () => ({
        appVersion: "1.0.4",
        install: "automatic",
        state: { status: "current" },
      }),
      onChange: () => () => {},
      getReleaseNotes,
    },
  });
  const { Providers } = await appProviders();
  return { Providers, getReleaseNotes };
}

test("a user without a checkpoint gets notes once and can page through four feature announcements", async () => {
  const notes = Array.from({ length: 4 }, (_, index) => ({
    version: "1.0.4",
    title: `Announcement ${index + 1}`,
    description: `Short feature description ${index + 1}.`,
  }));
  const { Providers, getReleaseNotes } = await setup(notes);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText("Announcement 1")).toBeDefined());
  expect(getReleaseNotes).toHaveBeenCalledWith({ previous: null });
  expect(preferences.releaseNotesVersion.read()).toBe("1.0.4");
  for (const number of [2, 3, 4]) {
    fireEvent.click(view.getByRole("button", { name: "Next" }));
    expect(view.getByText(`Announcement ${number}`)).toBeDefined();
  }
  fireEvent.click(view.getByRole("button", { name: "Previous announcement" }));
  expect(view.getByRole("dialog", { name: "Announcement 3" })).toBeDefined();
  fireEvent.keyDown(view.getByRole("dialog"), { key: "ArrowLeft" });
  expect(view.getByRole("dialog", { name: "Announcement 2" })).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "Previous announcement" }));
  expect(view.getByRole("dialog", { name: "Announcement 1" })).toBeDefined();
  for (const _ of [2, 3, 4]) fireEvent.click(view.getByRole("button", { name: "Next" }));
  fireEvent.click(view.getByRole("button", { name: "Done" }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(preferences.releaseNotesEnabled.read()).toBe(true);
  view.unmount();
  const reopened = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(reopened.queryByRole("dialog")).toBeNull());
  expect(getReleaseNotes).toHaveBeenCalledTimes(1);
});

test("a failed media preview does not hide the announcement or its navigation", async () => {
  const { Providers } = await setup([
    {
      version: "1.0.4",
      title: "Connected work",
      description: "Keep the discussion beside the task.",
      media: { type: "image", src: "https://github.com/user-attachments/assets/preview.png" },
    },
  ]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByRole("img", { name: "Connected work" })).toBeDefined());
  fireEvent.error(view.getByRole("img", { name: "Connected work" }));
  expect(view.getByText("Preview unavailable")).toBeDefined();
  expect(view.getByText("Keep the discussion beside the task.")).toBeDefined();
  fireEvent.click(view.getByRole("button", { name: "Done" }));
  expect(view.queryByRole("dialog")).toBeNull();
});

test("paging resets announcement scroll without resetting it at a navigation boundary", async () => {
  const { Providers } = await setup([
    { version: "1.0.4", title: "First feature", description: "First description." },
    { version: "1.0.4", title: "Second feature", description: "Second description." },
  ]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText("First feature")).toBeDefined());
  const body = view.getByRole("dialog").querySelector<HTMLElement>('[data-slot="dialog-body"]');
  if (!body) throw new Error("Missing announcement body.");
  body.scrollTop = 120;
  fireEvent.keyDown(view.getByRole("dialog"), { key: "ArrowLeft" });
  expect(body.scrollTop).toBe(120);
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(body.scrollTop).toBe(0);
  expect(view.getByRole("dialog", { name: "Second feature" })).toBeDefined();
});

test("returning to the first announcement keeps keyboard navigation inside the dialog", async () => {
  const { Providers } = await setup([
    { version: "1.0.4", title: "First feature", description: "First description." },
    { version: "1.0.4", title: "Second feature", description: "Second description." },
  ]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText("First feature")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  const previous = view.getByRole("button", { name: "Previous announcement" });
  previous.focus();
  fireEvent.click(previous);
  expect(document.activeElement).toBe(view.getByRole("dialog"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
  expect(view.getByRole("dialog", { name: "Second feature" })).toBeDefined();
});

test("a release with no curated notes saves the checkpoint without an empty dialog", async () => {
  const { Providers, getReleaseNotes } = await setup([]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(getReleaseNotes).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(preferences.releaseNotesVersion.read()).toBe("1.0.4"));
  expect(view.queryByRole("dialog")).toBeNull();
});

test("a failed fetch does not consume the notes or block the workspace", async () => {
  const { Providers, getReleaseNotes } = await setup(new Error("offline"), "1.0.1");
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(getReleaseNotes).toHaveBeenCalledTimes(1));
  expect(preferences.releaseNotesVersion.read()).toBe("1.0.1");
  expect(view.queryByRole("dialog")).toBeNull();
});

test("hiding future notes closes the dialog and re-enabling does not replay the handled version", async () => {
  const { Providers, getReleaseNotes } = await setup([
    { version: "1.0.4", title: "New features", description: "Work with your team." },
  ]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText("New features")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "Hide future notes" }));
  expect(preferences.releaseNotesEnabled.read()).toBe(false);
  expect(view.queryByRole("dialog")).toBeNull();
  await act(async () => preferences.releaseNotesEnabled.write(true));
  await waitFor(() => expect(view.queryByRole("dialog")).toBeNull());
  expect(getReleaseNotes).toHaveBeenCalledTimes(1);
});

test("the header close action dismisses notes without disabling future announcements", async () => {
  const { Providers } = await setup([
    { version: "1.0.4", title: "New features", description: "Work with your team." },
  ]);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(view.getByText("New features")).toBeDefined());
  fireEvent.click(view.getByRole("button", { name: "Close" }));
  expect(view.queryByRole("dialog")).toBeNull();
  expect(preferences.releaseNotesEnabled.read()).toBe(true);
});

test("disabled release notes advance the checkpoint without fetching announcements", async () => {
  const { Providers, getReleaseNotes } = await setup([], "1.0.1");
  preferences.releaseNotesEnabled.write(false);
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(preferences.releaseNotesVersion.read()).toBe("1.0.4"));
  expect(getReleaseNotes).not.toHaveBeenCalled();
  expect(view.queryByRole("dialog")).toBeNull();
});

test("a downgrade keeps the higher checkpoint instead of replaying notes after reinstalling", async () => {
  const { Providers, getReleaseNotes } = await setup(null, "1.0.5");
  const view = render(
    <Providers>
      <ReleaseNotes />
    </Providers>,
  );
  await waitFor(() => expect(getReleaseNotes).toHaveBeenCalledTimes(1));
  expect(preferences.releaseNotesVersion.read()).toBe("1.0.5");
  expect(view.queryByRole("dialog")).toBeNull();
});
