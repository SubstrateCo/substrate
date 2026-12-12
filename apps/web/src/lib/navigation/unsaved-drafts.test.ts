import {
  confirmDiscardDrafts,
  confirmDiscardPanelDrafts,
  leaveDocument,
  registerUnsavedDraft,
  unsavedDraftNames,
  registerDraftSource,
  registerDraftConfirmation,
  messageDraftText,
} from "./unsaved-drafts";
import { describe, expect, mock, test } from "bun:test";

describe("unsaved drafts", () => {
  test("a saved message survives reload but sign-out must ask before deleting it", async () => {
    const stop = registerDraftSource({
      entries: () => [["channel", "Not yet sent"]],
      unsavedEntries: () => [],
    });
    const ask = mock(async () => false);
    const unregister = registerDraftConfirmation(ask);
    try {
      expect(await confirmDiscardDrafts()).toBe(true);
      expect(await confirmDiscardDrafts("sign-out")).toBe(false);
      expect(ask).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      unregister();
    }
  });

  test("lets a document exit proceed when nothing is unsaved", async () => {
    expect(await confirmDiscardDrafts()).toBe(true);
  });

  test("asks once for several dirty drafts and follows the answer", async () => {
    const first = mock(() => Promise.resolve(false));
    const second = mock(() => Promise.resolve(true));
    const unregisterFirst = registerUnsavedDraft(first);
    const unregisterSecond = registerUnsavedDraft(second);

    expect(await confirmDiscardDrafts()).toBe(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    unregisterFirst();
    unregisterSecond();
  });

  test("gives the question the name of every dirty draft", async () => {
    const ask = mock((_names: readonly string[]) => Promise.resolve(true));
    const unregister = [
      registerUnsavedDraft(ask, "Project details"),
      registerUnsavedDraft(() => Promise.resolve(true), "Task edits"),
      registerUnsavedDraft(() => Promise.resolve(true), "Task edits"),
      registerUnsavedDraft(() => Promise.resolve(true)),
    ];

    await confirmDiscardDrafts();

    expect(ask).toHaveBeenCalledWith(["Project details", "Task edits"]);
    for (const stop of unregister) stop();
    expect(unsavedDraftNames()).toEqual([]);
  });

  test("stops asking once the draft is saved or discarded", async () => {
    const ask = mock(() => Promise.resolve(false));
    registerUnsavedDraft(ask)();

    expect(await confirmDiscardDrafts()).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});

test("switching panels protects record edits without asking to discard saved message drafts", async () => {
  const stopMessages = registerDraftSource({ entries: () => [["thread", "Unsent reply"]] });
  const ask = mock(async () => false);
  const stopFallback = registerDraftConfirmation(ask);
  expect(await confirmDiscardPanelDrafts()).toBe(true);
  expect(ask).not.toHaveBeenCalled();
  const stopPage = registerUnsavedDraft(ask, "Project edits");
  expect(await confirmDiscardPanelDrafts()).toBe(true);
  const stopRecord = registerUnsavedDraft(ask, "Task edits", true);
  expect(await confirmDiscardPanelDrafts()).toBe(false);
  expect(ask).toHaveBeenCalledWith(["Task edits"]);
  expect(messageDraftText()).toBe("Unsent reply");
  stopRecord();
  stopPage();
  stopFallback();
  stopMessages();
});

test("unmounted conversation drafts prevent reload unless explicitly discarded", async () => {
  const values = new Map([
    ["conversation", "Unsent message"],
    ["thread", "Unsent reply"],
  ]);
  const stop = registerDraftSource({ entries: () => [...values] });
  const exits: string[] = [];
  const location = {
    reload: () => {
      exits.push("reload");
    },
    assign: () => {},
  };
  const refuse = registerDraftConfirmation(async () => false);
  expect(await leaveDocument(null, undefined, location)).toBe(false);
  expect(exits).toEqual([]);
  expect(messageDraftText()).toBe("Unsent message\n\nUnsent reply");
  refuse();
  const consent = registerDraftConfirmation(async () => true);
  expect(await leaveDocument(null, undefined, location)).toBe(true);
  expect(exits).toEqual(["reload"]);
  // Consent does not erase text or send state if an update fails before it closes the page.
  expect(values.get("conversation")).toBe("Unsent message");
  consent();
  stop();
});

describe("leaving the document", () => {
  function recordingLocation() {
    const exits: string[] = [];
    return {
      exits,
      location: {
        assign: (url: string | URL) => void exits.push(String(url)),
        reload: () => void exits.push("reload"),
      },
    };
  }

  test("stays, without preparing, when the person keeps editing", async () => {
    const { exits, location } = recordingLocation();
    const prepare = mock(() => Promise.resolve());
    const unregister = registerUnsavedDraft(() => Promise.resolve(false));

    expect(await leaveDocument("/login", prepare, location)).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
    expect(exits).toEqual([]);
    unregister();
  });

  test("prepares, then loads the destination after the person agrees", async () => {
    const { exits, location } = recordingLocation();
    const unregister = registerUnsavedDraft(() => Promise.resolve(true));

    expect(await leaveDocument("/login", async () => void exits.push("prepare"), location)).toBe(
      true,
    );
    expect(exits).toEqual(["prepare", "/login"]);
    unregister();
  });

  test("stays when preparing fails", async () => {
    const { exits, location } = recordingLocation();
    const outcome = await leaveDocument(
      "/login",
      () => Promise.reject(new Error("offline")),
      location,
    ).catch((error: Error) => error);
    expect(outcome).toMatchObject({ message: "offline" });
    expect(exits).toEqual([]);
  });

  test("reloads the current address without a destination", async () => {
    const { exits, location } = recordingLocation();
    expect(await leaveDocument(null, undefined, location)).toBe(true);
    expect(exits).toEqual(["reload"]);
  });
});

test("reload flushes durable drafts and does not ask to discard recoverable text", async () => {
  let saved = false;
  const stop = registerDraftSource({
    entries: () => [["conversation", "recoverable"]],
    unsavedEntries: () => (saved ? [] : [["conversation", "recoverable"]]),
    flush: async () => {
      saved = true;
    },
  });
  const ask = mock(async () => false);
  const stopAsk = registerDraftConfirmation(ask);
  const reload = mock(() => {});
  expect(await leaveDocument(null, undefined, { reload, assign: () => {} })).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
  expect(messageDraftText()).toBe("recoverable");
  stopAsk();
  stop();
});
