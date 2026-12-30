import { createPresenceScriptRunner } from "./script-runner";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const sha = "0123456789012345678901234567890123456789";

test("a NOSCRIPT prefix in a different error code does not replay a renewal", async () => {
  const failure = new Error("NOSCRIPTING disabled");
  let evaluations = 0;
  const run = createPresenceScriptRunner(async (command) => {
    if (command === "SCRIPT") return sha;
    evaluations++;
    throw failure;
  });
  await rejects(run(["renew"]), (error) => error === failure);
  expect(evaluations).toBe(1);
});

test("a second miss stops the retry and forces a fresh load on the next call", async () => {
  let loads = 0;
  let evaluations = 0;
  const run = createPresenceScriptRunner(async (command) => {
    if (command === "SCRIPT") {
      loads++;
      return sha;
    }
    if (++evaluations <= 2) throw new Error("NOSCRIPT");
    return "active";
  });
  await rejects(run(["read"]), /NOSCRIPT/);
  expect(await run(["read"])).toBe("active");
  expect(loads).toBe(3);
  expect(evaluations).toBe(3);
});

test("concurrent misses share a failed reload and the next call loads again", async () => {
  const failure = new Error("Connection closed");
  let loads = 0;
  const run = createPresenceScriptRunner(async (command) => {
    if (command === "SCRIPT") {
      if (++loads === 2) throw failure;
      return sha;
    }
    if (loads === 1) throw new Error("NOSCRIPT");
    return "active";
  });
  await Promise.all(
    ["read", "renew"].map((op) => rejects(run([op]), (error) => error === failure)),
  );
  expect(await run(["read"])).toBe("active");
  expect(loads).toBe(3);
});

test("an invalid load reply is neither evaluated nor cached", async () => {
  let loads = 0;
  const run = createPresenceScriptRunner(async (command, args) => {
    if (command === "SCRIPT") return ++loads === 1 ? "g".repeat(40) : sha;
    return args[0]!;
  });
  await rejects(run(["read"]));
  expect(await run(["read"])).toBe(sha);
});

test("a late NOSCRIPT from the same flush reuses the completed reload", async () => {
  const delayed = Promise.withResolvers<string>();
  const started = Promise.withResolvers<void>();
  let loads = 0;
  const run = createPresenceScriptRunner(async (command, args) => {
    if (command === "SCRIPT") {
      loads++;
      return sha;
    }
    if (loads > 1) return args[1]!;
    if (args[1] === "read") {
      started.resolve();
      return delayed.promise;
    }
    throw new Error("NOSCRIPT");
  });
  const read = run(["read"]);
  await started.promise;
  expect(await run(["renew"])).toBe("renew");
  delayed.reject(new Error("NOSCRIPT"));
  expect(await read).toBe("read");
  expect(loads).toBe(2);
});

test("presence sends the script once then uses SHA for repeated reads and renewals", async () => {
  let loads = 0;
  const evaluations: string[][] = [];
  const run = createPresenceScriptRunner(async (command, args) => {
    if (command === "SCRIPT") {
      loads++;
      return sha;
    }
    evaluations.push(args);
    return "active";
  });
  await Promise.all([run(["read"]), run(["renew"]), run(["read"])]);
  expect(loads).toBe(1);
  expect(evaluations.filter((args) => args[0] === sha && args[1] === "read")).toHaveLength(2);
  expect(evaluations.filter((args) => args[0] === sha && args[1] === "renew")).toHaveLength(1);
});

test("presence reloads after NOSCRIPT once and does not retry an ordinary outage", async () => {
  let loads = 0;
  let evaluations = 0;
  let outage = false;
  const run = createPresenceScriptRunner(async (command) => {
    if (command === "SCRIPT") {
      loads++;
      return sha;
    }
    evaluations++;
    if (outage) throw new Error("Connection closed");
    if (evaluations === 1) throw new Error("NOSCRIPT No matching script");
    return "offline";
  });
  expect(await run(["read"])).toBe("offline");
  expect(loads).toBe(2);
  expect(evaluations).toBe(2);
  outage = true;
  await rejects(run(["renew"]), /Connection closed/);
  expect(loads).toBe(2);
  expect(evaluations).toBe(3);
});
