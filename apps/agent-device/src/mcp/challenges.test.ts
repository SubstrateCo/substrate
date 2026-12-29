import { oauthChallenges } from "./challenges.ts";
import type { createMcpConnectionService } from "./connection-service.ts";
import type { LoopbackCallback } from "./oauth.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("concurrent OAuth challenges in one organization preserve their own callback state", async () => {
  const challenges = oauthChallenges({
    platformOrigin: "https://platform.example",
    deviceId: crypto.randomUUID(),
    userId: "owner",
  });
  const received = new Map<string, URLSearchParams>();
  const service: Pick<ReturnType<typeof createMcpConnectionService>, "signIn" | "cancelSignIn"> = {
    async signIn({ id }, listen, openBrowser) {
      if (!listen || !openBrowser) throw new Error("Expected challenge-bound callbacks");
      const callback = await listen(0);
      openBrowser(`https://provider.example/authorize?state=state-${id}`);
      received.set(id, await callback.received);
    },
    async cancelSignIn() {},
  };
  // SAFETY: challenges use only the supplied sign-in lifecycle methods.
  const connections = service as ReturnType<typeof createMcpConnectionService>;
  try {
    const first = await challenges.start("org", "one", connections, { userId: "owner" });
    const second = await challenges.start("org", "two", connections, { userId: "owner" });
    await challenges.complete("org", "owner", {
      challengeId: first.challengeId,
      code: "first",
      state: "state-one",
    });
    await challenges.complete("org", "owner", {
      challengeId: second.challengeId,
      code: "second",
      state: "state-two",
    });
    expect(received.get("one")?.get("code")).toBe("first");
    expect(received.get("two")?.get("code")).toBe("second");
  } finally {
    await challenges.close();
  }
});

test("sign-in finishing without opening a browser settles the challenge instead of hanging", async () => {
  const challenges = oauthChallenges();
  const partial: Pick<ReturnType<typeof createMcpConnectionService>, "signIn" | "cancelSignIn"> = {
    signIn: async () => {},
    cancelSignIn: async () => {},
  };
  // SAFETY: challenges use only the two supplied sign-in lifecycle methods.
  const service = partial as ReturnType<typeof createMcpConnectionService>;
  try {
    await rejects(challenges.start("org", "connection", service), /completed without a browser/);
  } finally {
    await challenges.close();
  }
});

test("managed OAuth completes without a loopback port, rejects wrong state, owner and workspace, and consumes once", async () => {
  const deviceId = crypto.randomUUID();
  const challenges = oauthChallenges({
    platformOrigin: "https://platform.example",
    deviceId,
    userId: "owner",
  });
  const state = "random-provider-csrf-state";
  const completed = Promise.withResolvers<URLSearchParams>();
  let redirect = "";
  const service: Pick<ReturnType<typeof createMcpConnectionService>, "signIn" | "cancelSignIn"> = {
    async signIn(_input, listen) {
      if (!listen) throw new Error("Must use managed callback.");
      const callback: LoopbackCallback = await listen(0);
      redirect = callback.redirectUri;
      challenges.openBrowser(
        "org",
        `https://provider.example/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirect)}`,
      );
      completed.resolve(await callback.received);
      callback.close();
    },
    async cancelSignIn() {},
  };
  // SAFETY: challenges use only the two supplied sign-in lifecycle methods.
  const connections = service as ReturnType<typeof createMcpConnectionService>;
  try {
    const challenge = await challenges.start("org", "docs", connections, { userId: "owner" });
    const input = {
      challengeId: challenge.challengeId,
      state,
      code: "provider-code",
      iss: "https://provider.example",
    };
    expect(new URL(redirect).origin).toBe("https://platform.example");
    expect(new URL(redirect).searchParams.get("deviceId")).toBe(deviceId);
    await rejects(challenges.complete("org", "owner", { ...input, state: "wrong" }));
    await rejects(challenges.complete("org", "other", input));
    await rejects(challenges.complete("other", "owner", input));
    await challenges.complete("org", "owner", input);
    const result = await completed.promise;
    expect(Object.fromEntries(result)).toEqual({ code: input.code, state, iss: input.iss });
    await rejects(challenges.complete("org", "owner", input));
  } finally {
    await challenges.close();
  }
});

test("a local callback retains the connection service's loopback listener", async () => {
  const challenges = oauthChallenges({
    platformOrigin: "https://platform.example",
    deviceId: crypto.randomUUID(),
    userId: "owner",
  });
  let local = false;
  const finish = Promise.withResolvers<void>();
  const service: Pick<ReturnType<typeof createMcpConnectionService>, "signIn" | "cancelSignIn"> = {
    async signIn(_input, listen) {
      local = listen === undefined;
      await Promise.resolve();
      challenges.openBrowser("org", "https://provider.example/authorize");
      await finish.promise;
    },
    async cancelSignIn() {
      finish.resolve();
    },
  };
  // SAFETY: challenges use only the two supplied sign-in lifecycle methods.
  const connections = service as ReturnType<typeof createMcpConnectionService>;
  try {
    const challenge = await challenges.start("org", "docs", connections, {
      userId: "owner",
      localCallback: true,
    });
    expect(local).toBe(true);
    await challenges.cancel("org", challenge.challengeId);
  } finally {
    await challenges.close();
  }
});
