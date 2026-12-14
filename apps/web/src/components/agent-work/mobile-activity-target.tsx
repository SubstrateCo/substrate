import { useContext } from "react";

import { MobileActivityTargets } from "./workspace-activity-context";

export function MobileActivityTarget({ header }: { header: "conversation" | "thread" }) {
  const targets = useContext(MobileActivityTargets);
  return targets ? <div className="shrink-0 empty:hidden" ref={targets[header]} /> : null;
}
