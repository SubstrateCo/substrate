import {
  pushSubscriptionInput,
  pushUnsubscribeInput,
  visiblePushInput,
} from "@substrate/contracts/notifications/push";

import { environment } from "../../environment";
import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createPushRoutes(ep: Endpoints, publicKey?: string) {
  return new Hono()
    .get("/config", ...ep.user(async () => ({ publicKey: publicKey ?? null })))
    .post(
      "/visible",
      ...ep.userJson(visiblePushInput, (s, input) =>
        s.owner.push.visible(input.ids, environment.webURL),
      ),
    )
    .put(
      "/subscription",
      ...ep.userWrite(pushSubscriptionInput, (s, input) =>
        s.owner.push.save(s.session.session.id, input),
      ),
    )
    .delete(
      "/subscription",
      ...ep.userWrite(pushUnsubscribeInput, (s, input) => s.owner.push.remove(input.endpoint)),
    );
}
