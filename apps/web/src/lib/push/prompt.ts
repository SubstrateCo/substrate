import type { PushState } from "./support";

export function shouldOfferPush({
  desktop,
  standalone,
  dismissed,
  state,
}: {
  desktop: boolean;
  standalone: boolean;
  dismissed: boolean;
  state: PushState | undefined;
}) {
  return !desktop && standalone && !dismissed && state === "off";
}
