import { registerDevice } from "../test-support/agent-work";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect, type APIRequestContext } from "@playwright/test";

async function register(request: APIRequestContext) {
  const installation = crypto.randomUUID();
  await registerDevice(request, installation);
  const headers = { origin: appOrigin, "x-substrate-installation": installation };
  const response = await request.get("/api/v1/agents/devices", { headers });
  expect(response.ok()).toBe(true);
  const devices: { id: string; current: boolean }[] = (await response.json()).data;
  const current = devices.filter((device) => device.current);
  expect(current).toHaveLength(1);
  expect(current[0]).not.toHaveProperty("installationId");
  return { headers, id: current[0]!.id };
}

test("only registered desktops of the owner can be chosen at creation or when moving an agent", async ({
  actors,
  workspace,
}) => {
  const [account] = await workspace(actors.owner);
  const owner = account.request;
  const local = await register(owner);
  const remote = await register(owner);
  const foreign = await register(actors.outsider.request);
  const devices = (await (await owner.get("/api/v1/agents/devices")).json()).data;
  expect(devices).not.toContainEqual(expect.objectContaining({ id: foreign.id }));
  expect(devices).not.toContainEqual(expect.objectContaining({ current: true }));
  const save = (name: string, homeDeviceId?: string, headers = { origin: appOrigin }) =>
    owner.post("/api/v1/agents/actors/save", {
      headers,
      data: { name, homeDeviceId, instructions: "", harness: "claude", enabled: true },
    });
  expect((await save("Mobile", foreign.id)).status()).toBe(404);
  const browser = await save("Mobile", remote.id);
  expect(browser.ok()).toBe(true);
  const id = (await browser.json()).data.id;
  const desktop = await save("Local", undefined, local.headers);
  const override = await save("Override", remote.id, local.headers);
  const settings = async () =>
    (
      await (
        await owner.post("/api/v1/agents/list", {
          headers: local.headers,
          data: {},
        })
      ).json()
    ).data.runSettings;
  const home = (agentId: string, deviceId: string) =>
    expect.objectContaining({ agentId, homeDevice: expect.objectContaining({ id: deviceId }) });
  expect(await settings()).toEqual(
    expect.arrayContaining([
      home(id, remote.id),
      home((await desktop.json()).data.id, local.id),
      home((await override.json()).data.id, remote.id),
    ]),
  );
  const move = (deviceId: string) =>
    owner.post("/api/v1/agents/actors/home", {
      headers: { origin: appOrigin },
      data: { id, deviceId },
    });
  expect((await move(foreign.id)).status()).toBe(404);
  expect(await settings()).toContainEqual(home(id, remote.id));
  expect((await move(local.id)).ok()).toBe(true);
  expect(await settings()).toContainEqual(home(id, local.id));
});
