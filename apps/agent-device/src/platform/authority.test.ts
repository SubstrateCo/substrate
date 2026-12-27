import { pairingFixture } from "../test-support.ts";
import { DeviceAuthority } from "./authority.ts";
import { createPlatformClient } from "./client.ts";
import { expect, test } from "bun:test";

test("one revoked organization's catalog does not hide healthy catalogs and recovers on the next read", async () => {
  const { state } = pairingFixture();
  let failed = true;
  const authority = new DeviceAuthority(
    createPlatformClient({
      state,
      save: async () => {},
      onFenced: () => {},
      fetch: async (url) => {
        const org = new URL(url).searchParams.get("organizationId");
        if (org === "org-a" && failed) throw new Error("Organization revoked");
        return Response.json({
          success: true,
          data: { agents: [], organizations: [{ id: org, name: org }], runSettings: [] },
        });
      },
    }),
  );
  expect((await authority.catalog()).organizations.map((org) => org.id)).toEqual(["org-b"]);
  failed = false;
  expect((await authority.catalog()).organizations.map((org) => org.id)).toEqual([
    "org-a",
    "org-b",
  ]);
});
