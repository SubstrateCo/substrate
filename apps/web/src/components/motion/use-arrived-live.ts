import { arrivedLive } from "@substrate/contracts/motion";

import { useState } from "react";

export function useArrivedLive(createdAt: string | Date) {
  const [mountedAt] = useState(Date.now);
  return arrivedLive(mountedAt, createdAt);
}
