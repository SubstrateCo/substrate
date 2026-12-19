import {
  apiProtocol,
  apiProtocolHeader,
  compatibilityFailure,
} from "@substrate/contracts/compatibility";

import { createCompatibilityController } from "./controller";
import { expect, mock, test } from "bun:test";

const supported = { supportedProtocols: [apiProtocol] };
const outdated = { supportedProtocols: [apiProtocol + 1] };
const transport = (fn: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) =>
  Object.assign(fn, { preconnect: globalThis.fetch.preconnect });

test("ten identical wake checks verify freshness without republishing the application snapshot", async () => {
  const policy = { supportedProtocols: [apiProtocol] };
  const read = mock(async () => Response.json(policy));
  const controller = createCompatibilityController(transport(read));
  const changed = mock(() => {});
  controller.subscribe(changed);
  await controller.check();
  const initial = controller.getSnapshot();
  for (let i = 0; i < 10; i++) await controller.check();
  expect(read).toHaveBeenCalledTimes(11);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot()).toBe(initial);
  policy.supportedProtocols.push(apiProtocol + 1);
  await controller.check();
  expect(controller.getSnapshot()).toEqual({ status: "compatible", policy });
  expect(changed).toHaveBeenCalledTimes(2);
});

test("a replaced ambient check cannot reblock after a newer explicit check succeeds", async () => {
  const answers: ((response: Response) => void)[] = [];
  const controller = createCompatibilityController(
    transport(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    ),
  );
  const ambient = controller.check();
  const explicit = controller.check(true);
  answers[1]!(Response.json(supported));
  await explicit;
  expect(controller.getSnapshot().status).toBe("compatible");
  answers[0]!(Response.json(outdated));
  await ambient;
  expect(controller.getSnapshot().status).toBe("compatible");
});

test("a new runtime block still defeats the newest explicit check's late success", async () => {
  let answer: ((response: Response) => void) | undefined;
  const controller = createCompatibilityController(
    transport(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    ),
  );
  const explicit = controller.check(true);
  controller.block(outdated);
  answer!(Response.json(supported));
  await explicit;
  expect(controller.getSnapshot()).toEqual({ status: "incompatible", policy: outdated });
});

test("startup suppresses business requests until a no-store public check succeeds", async () => {
  const bootstrap = mock(async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(init).toMatchObject({ cache: "no-store", credentials: "omit" });
    return Response.json(supported);
  });
  const controller = createCompatibilityController(transport(bootstrap));
  const business = mock(async () => Response.json({ saved: true }));
  const request = controller.wrap(transport(business));
  expect((await request("/api/v1/tasks")).status).toBe(409);
  expect(business).not.toHaveBeenCalled();
  await controller.check();
  expect((await request("/api/v1/tasks")).status).toBe(200);
  expect(business).toHaveBeenCalledTimes(1);
});

test("startup offline is unavailable, not an outdated-client verdict", async () => {
  const controller = createCompatibilityController(
    transport(async () => {
      throw new Error("offline");
    }),
  );
  await controller.check();
  expect(controller.getSnapshot()).toEqual({ status: "unavailable" });
  controller.block(outdated);
  await controller.check(true);
  expect(controller.getSnapshot()).toEqual({ status: "incompatible", policy: outdated });
});

test("a late successful check and ambient wake cannot clear a runtime block", async () => {
  let resolve: ((value: Response) => void) | undefined;
  let delayed = true;
  const bootstrap = transport(async () =>
    delayed
      ? new Promise<Response>((answer) => {
          resolve = answer;
        })
      : Response.json(supported),
  );
  const controller = createCompatibilityController(bootstrap);
  const old = controller.check();
  controller.block(outdated);
  resolve!(Response.json(supported));
  await old;
  expect(controller.getSnapshot().status).toBe("incompatible");
  delayed = false;
  await controller.check();
  expect(controller.getSnapshot().status).toBe("incompatible");
  await controller.check(true);
  expect(controller.getSnapshot().status).toBe("compatible");
});

test("typed 409 latches and suppresses later writes without changing signed storage PUTs", async () => {
  const controller = createCompatibilityController(transport(async () => Response.json(supported)));
  await controller.check();
  const calls: { input: string; init?: RequestInit }[] = [];
  const request = controller.wrap(
    transport(async (input, init) => {
      calls.push({ input: input instanceof Request ? input.url : input.toString(), init });
      return Response.json(compatibilityFailure(outdated), { status: 409 });
    }),
  );
  await request("/api/v1/tasks", { method: "POST" });
  expect(new Headers(calls[0]!.init?.headers).get(apiProtocolHeader)).toBe(String(apiProtocol));
  expect(controller.getSnapshot().status).toBe("incompatible");
  await request("/api/v1/tasks", { method: "POST" });
  expect(calls).toHaveLength(1);
  const signed = { method: "PUT", headers: { Authorization: "signature" }, body: "bytes" };
  await request("https://storage.example.test/upload", signed);
  expect(calls[1]?.init).toEqual(signed);
});

test("focus, online and resume share an in-flight bootstrap request", async () => {
  let resolve: ((value: Response) => void) | undefined;
  const fetcher = mock(
    () =>
      new Promise<Response>((answer) => {
        resolve = answer;
      }),
  );
  const controller = createCompatibilityController(transport(fetcher));
  const checks = [controller.check(), controller.check(), controller.check()];
  expect(fetcher).toHaveBeenCalledTimes(1);
  resolve!(Response.json(supported));
  await Promise.all(checks);
  expect(controller.getSnapshot().status).toBe("compatible");
});

test("an explicit recovery check after a runtime block does not inherit a stale in-flight explicit check", async () => {
  const answers: ((response: Response) => void)[] = [];
  const controller = createCompatibilityController(
    transport(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    ),
  );
  const beforeBlock = controller.check(true);
  controller.block(outdated);
  const recovery = controller.check(true);
  expect(answers).toHaveLength(2);
  answers[0]!(Response.json(supported));
  await beforeBlock;
  expect(controller.getSnapshot()).toEqual({ status: "incompatible", policy: outdated });
  answers[1]!(Response.json(supported));
  await recovery;
  expect(controller.getSnapshot()).toEqual({ status: "compatible", policy: supported });
});
