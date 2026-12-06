import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("page metadata requires a verified workspace session and a trusted mutation origin", async ({
  actors: { owner, outsider },
  request,
}) => {
  const href = "http://127.0.0.1/secret";
  const data = { organizationId: owner.organizationId, hrefs: [href] };
  const endpoint = "/api/v1/links/metadata";
  await concurrently(
    async () =>
      expect(
        (await request.post(endpoint, { headers: { origin: appOrigin }, data })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await outsider.request.post(endpoint, {
            headers: { origin: appOrigin },
            data,
          })
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (
          await owner.request.post(endpoint, {
            headers: { origin: "https://untrusted.example" },
            data,
          })
        ).status(),
      ).toBe(403),
    // The member from a trusted origin is let through. These servers never fetch titles
    // (SUBSTRATE_FETCH_LINK_TITLES=0), so this does not test the private-address guard;
    // src/v1/links/service.test.ts does.
    async () => {
      const allowed = await owner.request.post(endpoint, { headers: { origin: appOrigin }, data });
      expect(allowed.ok()).toBe(true);
      expect(await allowed.json()).toEqual({
        success: true,
        data: { titles: [{ href, title: null }] },
      });
    },
    ...[["file:///etc/passwd"], [], Array.from({ length: 33 }, () => href)].map(
      (hrefs) => async () =>
        expect(
          (
            await owner.request.post(endpoint, {
              headers: { origin: appOrigin },
              data: { ...data, hrefs },
            })
          ).status(),
        ).toBe(400),
    ),
  );
});
