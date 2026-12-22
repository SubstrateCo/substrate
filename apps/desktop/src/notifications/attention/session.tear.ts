import { createAttentionSession } from "./session.ts";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

type Action = { op: "alice" | "bob" | "signOut" | "signIn" };

function open() {
  const desktop = { signedIn: true, count: 0 };
  const session = createAttentionSession({
    token: () => "alice-session",
    readIdentity: async () => ({ userId: "alice", verified: true }),
    apply(count) {
      desktop.count = count;
    },
  });
  return { desktop, session };
}

const badge = host<ReturnType<typeof open>, Action, null, ReturnType<typeof open>["desktop"]>({
  open,
  async act({ session, desktop }, { op }) {
    if (op === "signOut") {
      desktop.signedIn = false;
      session.suspend();
    } else if (op === "signIn") {
      desktop.signedIn = true;
      session.resume();
    } else {
      await session.set({ userId: op, count: op === "alice" ? 1 : 2 });
    }
    return null;
  },
  observe: ({ desktop }) => ({ ...desktop }),
  close: ({ session }) => session.clear(),
});

export default test<Action, undefined, { badge: typeof badge }>({
  id: "attention-session",
  hosts: { badge },
  concurrency: 2,
  maxSteps: 10,
  choices: () => [
    choice<Action>({ op: "alice" }),
    choice<Action>({ op: "bob" }),
    choice<Action>({ op: "signOut" }),
    choice<Action>({ op: "signIn" }),
  ],
  act(w, action) {
    w.hosts.badge.send(action);
  },
  check({ snapshots: { badge } }) {
    expect(badge.count === 2, "other-account-never-sets-badge").toEqual(false);
    if (!badge.signedIn) expect(badge.count, "sign-out-clears-in-flight-counts").toEqual(0);
  },
});
