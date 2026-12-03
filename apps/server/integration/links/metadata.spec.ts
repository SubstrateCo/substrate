import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("page metadata requires a verified workspace session and a trusted mutation origin", async ({
  actors: { owner, outsider },
  request,
}) => {
  const data = { organizationId: owner.organizationId, href: "http://127.0.0.1/secret" };
  const endpoint = "/api/v1/links/metadata";
  expect((await request.post(endpoint, { headers: { origin: appOrigin }, data })).status()).toBe(
    401,
  );
  expect(
    (
      await outsider.request.post(endpoint, {
        headers: { origin: appOrigin },
        data,
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await owner.request.post(endpoint, {
        headers: { origin: "https://untrusted.example" },
        data,
      })
    ).status(),
  ).toBe(403);
  const blocked = await owner.request.post(endpoint, { headers: { origin: appOrigin }, data });
  expect(blocked.ok()).toBe(true);
  expect(await blocked.json()).toEqual({ success: true, data: { title: null } });
  for (const href of ["file:///etc/passwd", "javascript:alert(1)", "not a URL"]) {
    expect(
      (
        await owner.request.post(endpoint, {
          headers: { origin: appOrigin },
          data: { ...data, href },
        })
      ).status(),
    ).toBe(400);
  }
});
