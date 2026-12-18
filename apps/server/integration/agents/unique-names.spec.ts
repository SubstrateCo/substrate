import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect, type APIRequestContext } from "@playwright/test";

test("workspace members cannot claim the same normalized agent name through the API", async ({
  actors,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const name = `Jarvis ${crypto.randomUUID()}`;
  const save = (request: APIRequestContext, name: string, id?: string) =>
    request.post(id ? "/api/v1/agents/actors/update" : "/api/v1/agents/actors/save", {
      headers: { origin: appOrigin },
      data: { id, name, instructions: "Help", harness: "opencode", enabled: false },
    });
  const results = await Promise.all([
    save(owner.request, name),
    save(member.request, `\t${name.toLowerCase()} `),
  ]);
  expect(results.map((result) => result.status()).sort((a, b) => a - b)).toEqual([200, 409]);
  const conflict = results.find((result) => result.status() === 409)!;
  expect(await conflict.json()).toMatchObject({
    error: { code: "CONFLICT", message: "Agent name already taken in this workspace." },
  });
  const other = await save(member.request, `Other ${name}`);
  expect(other.ok()).toBe(true);
  const id: string = (await other.json()).data.id;
  const renamed = await save(member.request, name.toUpperCase(), id);
  expect(renamed.status()).toBe(409);
  expect(await renamed.json()).toMatchObject({
    error: { code: "CONFLICT", message: "Agent name already taken in this workspace." },
  });
  expect((await save(actors.outsider.request, name)).ok()).toBe(true);
});
