import { QueryClient } from "@tanstack/react-query";

import { clearAppData } from "../organizations/apps/cache";
import { privateQueries, recheckPrivate, resetPrivate } from "../realtime/access/private-access";
import {
  interfaceSharePreviewQueryOptions,
  interfaceSnapshotQueryOptions,
  interfacesQueryOptions,
  invalidateInterfacePrivateData,
} from "./options";
import { expect, test } from "bun:test";

test("access revocation and app changes clear cached private interface snapshots only for that workspace", async () => {
  const client = new QueryClient();
  const listKey = interfacesQueryOptions("org").queryKey;
  const snapshotKey = interfaceSnapshotQueryOptions("org", "ui-1").queryKey;
  const previewKey = interfaceSharePreviewQueryOptions("org", "ui-1", "actor-1").queryKey;
  const otherOrgSnapshotKey = interfaceSnapshotQueryOptions("other", "ui-1").queryKey;
  const seed = () => {
    client.setQueryData(listKey, [
      { interfaceId: "ui-1", name: "Ops", description: "", version: 1 },
    ]);
    client.setQueryData(snapshotKey, {
      interfaceId: "ui-1",
      name: "Ops",
      description: "",
      version: 1,
      root: { type: "Text", props: { text: "Secret row" }, children: [] },
      canShare: false,
      unavailableSources: [],
    });
    client.setQueryData(previewKey, { ready: false, missing: [] });
    client.setQueryData(otherOrgSnapshotKey, {
      interfaceId: "ui-1",
      name: "Other",
      description: "",
      version: 1,
      root: { type: "Text", props: { text: "Other org" }, children: [] },
      canShare: false,
      unavailableSources: [],
    });
  };
  try {
    seed();
    await recheckPrivate(client, privateQueries("org", "viewer"));
    expect(client.getQueryData(snapshotKey)).toBeUndefined();
    expect(client.getQueryData(previewKey)).toBeUndefined();
    expect(client.getQueryData(otherOrgSnapshotKey)).toBeDefined();

    seed();
    await resetPrivate(client, "org", privateQueries("org", "viewer"));
    expect(client.getQueryData(listKey)).toBeUndefined();
    expect(client.getQueryData(snapshotKey)).toBeUndefined();
    expect(client.getQueryData(previewKey)).toBeUndefined();
    expect(client.getQueryData(otherOrgSnapshotKey)).toBeDefined();

    seed();
    await clearAppData(client, "org", "viewer");
    expect(client.getQueryData(listKey)).toBeUndefined();
    expect(client.getQueryData(snapshotKey)).toBeUndefined();
    expect(client.getQueryData(previewKey)).toBeUndefined();
    expect(client.getQueryData(otherOrgSnapshotKey)).toBeDefined();

    seed();
    await invalidateInterfacePrivateData(client, "org", "ui-1");
    expect(client.getQueryData(snapshotKey)).toBeUndefined();
    expect(client.getQueryData(previewKey)).toBeUndefined();
    expect(client.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(client.getQueryData(otherOrgSnapshotKey)).toBeDefined();
  } finally {
    client.clear();
  }
});
