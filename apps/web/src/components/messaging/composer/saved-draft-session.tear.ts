import { createSavedDraftSession } from "./saved-draft-session";
import { sendSavedDraft } from "./send-saved-draft";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";

const key = "org:c1:channel";
type Action =
  | { op: "edit"; text: string }
  | { op: "send"; file: string }
  | { op: "complete" | "fail" | "revoke" };
type App = {
  session: ReturnType<typeof createSavedDraftSession>;
  finish?: (failed: boolean) => Promise<void>;
};
type Snapshot = { text: string; pending: boolean };

const composer = host<App, Action, null, Snapshot>({
  open: () => ({
    session: createSavedDraftSession({ userId: "alice", organizationId: "org" }),
  }),
  async act(app, action) {
    const { session } = app;
    const { drafts, requests } = session;
    if (action.op === "edit") {
      drafts.set(key, action.text);
    } else if (action.op === "revoke") {
      session.keep(() => false);
      assert(!requests.has(key), "revocation-forgets-retry");
    } else if (action.op === "send") {
      const sent = drafts.capture(key);
      const body = sent.text?.trim();
      if (!body || app.finish) return null;
      const prior = requests.get(key);
      const attachmentFileIds = action.file ? [action.file] : [];
      const response = Promise.withResolvers<boolean>();
      const offline = new Error("offline");
      // Exercise local send completion separately from Bun's unavailable IndexedDB.
      const done = sendSavedDraft({
        draftKey: key,
        body,
        attachmentFileIds,
        requests,
        persist: async () => true,
        send: async () => {
          if (await response.promise) throw offline;
        },
        onSuccess() {
          const before = drafts.capture(key);
          drafts.clear(key, sent);
          expect(drafts.get(key) ?? null, "late-success-preserves-newer-edit").toEqual(
            before.revision === sent.revision ? "" : (before.text ?? null),
          );
        },
      });
      const request = requests.get(key);
      assert(!!request?.id, "retry-has-id");
      if (prior) {
        expect(request.id === prior.id, "retry-id-matches-payload").toEqual(
          prior.body === JSON.stringify([body, attachmentFileIds]),
        );
      }
      app.finish = async (failed) => {
        response.resolve(failed);
        try {
          await done;
        } catch (error) {
          if (error !== offline) throw error;
          if (drafts.capture(key).revision === sent.revision) {
            assert(requests.get(key)?.id === request.id, "failed-send-keeps-id");
          }
        }
      };
    } else if (app.finish) {
      const { finish } = app;
      delete app.finish;
      await finish(action.op === "fail");
    }
    return null;
  },
  async observe({ session, finish }) {
    await session.flush();
    const text = session.drafts.get(key) ?? "";
    if (text) {
      expect(session.unsavedEntries(), "failed-flush-keeps-latest").toEqual([[key, text]]);
    }
    return { text, pending: !!finish };
  },
  async close({ session, finish }) {
    session.reset();
    await finish?.(false);
  },
});

export default test<Action, Record<string, never>, { composer: typeof composer }>({
  id: "saved-draft-session",
  maxSteps: 10,
  concurrency: 2,
  hosts: { composer },
  state: () => ({}),
  choices(w) {
    const { text, pending } = w.snapshots.composer;
    const actions: Choice<Action>[] = ["a", "b", ""].map((value) =>
      choice<Action>({ op: "edit", text: value }),
    );
    actions.push(choice<Action>({ op: "revoke" }));
    if (pending) {
      actions.push(choice<Action>({ op: "complete" }, 2), choice<Action>({ op: "fail" }, 3));
    } else if (text) {
      for (const file of ["", "f"]) actions.push(choice<Action>({ op: "send", file }, 2));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.composer.send(action);
  },
});
