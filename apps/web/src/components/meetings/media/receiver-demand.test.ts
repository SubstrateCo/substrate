import { createReceiverDemandWriter } from "./receiver-demand";
import type { ReceiverDemand } from "./types";
import { expect, test } from "bun:test";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

test("a delayed narrow-stage heartbeat cannot overwrite restored camera demand", async () => {
  const started = deferred();
  const release = deferred();
  let persisted: ReceiverDemand[] = [];
  let first = true;
  const write = createReceiverDemandWriter(async (readLatest) => {
    const payload = readLatest();
    if (first) {
      first = false;
      started.resolve();
      await release.promise;
    }
    persisted = payload;
    return { closedPublications: [] };
  });
  const narrow = write([{ participantId: "other", source: "microphone" }]);
  await started.promise;
  const restored: ReceiverDemand[] = [
    { participantId: "other", source: "microphone" },
    { participantId: "other", source: "camera" },
  ];
  const visibilityChange = write(restored);
  const heartbeat = write(restored);
  release.resolve();
  await Promise.all([narrow, visibilityChange, heartbeat]);
  expect(persisted).toEqual(restored);
});

test("a heartbeat waiting behind another signaling request uses demand current at dispatch", async () => {
  const dispatch = deferred();
  const transmitted: ReceiverDemand[][] = [];
  const write = createReceiverDemandWriter(async (readLatest) => {
    await dispatch.promise;
    transmitted.push(readLatest());
    return { closedPublications: [] };
  });
  const queuedNarrow = write([]);
  const camera: ReceiverDemand[] = [{ participantId: "other", source: "camera" }];
  const restored = write(camera);
  dispatch.resolve();
  await Promise.all([queuedNarrow, restored]);
  expect(transmitted).toEqual([camera, camera]);
});
