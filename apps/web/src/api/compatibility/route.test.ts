import { apiProtocol, type CompatibilityPolicy } from "@substrate/contracts/compatibility";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";

import { createCompatibilityController } from "./controller";
import { createCompatibilityLoader } from "./route";
import { expect, mock, test } from "bun:test";

const supported = { supportedProtocols: [apiProtocol] };

function fixture(fetcher: () => Promise<Response>) {
  const controller = createCompatibilityController(
    Object.assign(fetcher, { preconnect: globalThis.fetch.preconnect }),
  );
  const loadData = mock((policy: CompatibilityPolicy) => policy);
  const root = createRootRoute({ beforeLoad: createCompatibilityLoader(controller) });
  const child = createRoute({
    getParentRoute: () => root,
    path: "/",
    loader: ({ context }) => loadData(context.compatibilityPolicy),
  });
  const router = createRouter({
    routeTree: root.addChildren([child]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    isServer: true,
  });
  return { controller, loadData, router };
}

test("initial route data waits for compatibility and receives the confirmed policy", async () => {
  let resolve!: (response: Response) => void;
  const fetcher = mock(() => new Promise<Response>((answer) => (resolve = answer)));
  const f = fixture(fetcher);
  const loading = f.router.load();
  expect(f.loadData).not.toHaveBeenCalled();
  resolve(Response.json(supported));
  await loading;
  expect(f.loadData).toHaveBeenCalledTimes(1);
  expect(f.loadData).toHaveBeenCalledWith(supported);
  await f.router.invalidate();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test.each(["incompatible", "offline"])(
  "%s startup stops child loaders and can recover without a page reload",
  async (failure) => {
    let recovering = false;
    const f = fixture(async () => {
      if (recovering) return Response.json(supported);
      if (failure === "offline") throw new Error("offline");
      return Response.json({ supportedProtocols: [apiProtocol + 1] });
    });
    await f.router.load();
    expect(f.loadData).not.toHaveBeenCalled();
    recovering = true;
    await f.controller.check(true);
    await f.router.invalidate();
    expect(f.loadData).toHaveBeenCalledTimes(1);
    expect(f.loadData).toHaveBeenCalledWith(supported);
  },
);

test("a runtime block does not turn an open route into a startup error during revalidation", async () => {
  const f = fixture(async () => Response.json(supported));
  await f.router.load();
  f.controller.block({ supportedProtocols: [apiProtocol + 1] });
  await f.router.invalidate();
  expect(f.controller.getSnapshot().status).toBe("incompatible");
  expect(f.router.state.matches.every((match) => match.status === "success")).toBe(true);
});
