import type { RealtimeHint } from "@substrate/contracts/realtime";

import { createCommittedPublisher } from "./committed";
import { expect, test } from "bun:test";

test("committed publishing preserves the result and only triggers requested mail and push", async () => {
  const published: RealtimeHint[][] = [];
  let triggers = 0;
  let pushes = 0;
  const publish = createCommittedPublisher({
    publish: async (hints) => {
      published.push(hints);
    },
    sharingMail: {
      trigger: () => {
        triggers++;
      },
    },
    push: {
      trigger: () => {
        pushes++;
      },
    },
  });
  const hints: RealtimeHint[] = [{ audience: ["user", "owner"], domain: "access" }];
  expect(await publish({ result: "saved", hints })).toBe("saved");
  expect(published).toEqual([hints]);
  expect(triggers).toBe(0);
  expect(await publish({ result: null, hints: [], mail: ["sharing"] })).toBeNull();
  expect(published).toEqual([hints, []]);
  expect(triggers).toBe(1);
  expect(pushes).toBe(0);
  await publish({ result: null, hints: [], push: true });
  expect(pushes).toBe(1);
});
