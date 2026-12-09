import { sandboxEnvironment, sandboxRequest } from "./policy.ts";
import { expect, test } from "bun:test";
import { join, resolve } from "node:path";

const root = resolve("sandbox-policy-fixture");
const workspace = join(root, "agent");
const runtime = join(root, "runtime");
const launch = {
  command: join(runtime, "node"),
  args: ["agent.js"],
  cwd: workspace,
  stateDirectory: join(workspace, ".runtime"),
  writablePaths: [workspace],
  readonlyPaths: [runtime],
  environment: { HOME: workspace },
};

test("sandbox policy does not turn ancestor traversal into file-content grants", () => {
  const request = sandboxRequest(launch, "win32");
  expect(request.filesystem?.readwritePaths).toEqual([workspace]);
  expect(request.filesystem?.readonlyPaths).toEqual([runtime]);
  expect(request.containment).toMatchObject({
    type: "processcontainer",
    config: { filesystem: { enumeratePaths: expect.arrayContaining([root]) } },
  });
  expect(request.network).toEqual({
    egress: { default: "allow" },
    ingress: { default: "allow", hostLoopback: "allow" },
  });
});

test("sandbox policy rejects drive-wide access instead of relaxing isolation", () => {
  expect(() => sandboxRequest({ ...launch, readonlyPaths: [resolve("/")] })).toThrow(
    "absolute non-root",
  );
});

test("sandbox traversal grants do not shadow executable read access", () => {
  const request = sandboxRequest(launch, "win32");
  if (request.containment?.type !== "processcontainer") throw new Error("Missing native policy");
  expect(request.containment.config?.filesystem?.enumeratePaths).not.toContain(runtime);
});

test("sandbox environment keeps explicit launch settings but excludes host secrets", () => {
  const result = sandboxEnvironment(
    {
      PATH: "/tools",
      HTTP_PROXY: "http://proxy",
      PRIVATE_APP_TOKEN: "secret",
      NODE_OPTIONS: "--inspect",
      HOME: "/host",
    },
    { HOME: workspace, ELECTRON_RUN_AS_NODE: "1" },
  );
  expect(result).toEqual({
    PATH: "/tools",
    HTTP_PROXY: "http://proxy",
    HOME: workspace,
    ELECTRON_RUN_AS_NODE: "1",
  });
});
