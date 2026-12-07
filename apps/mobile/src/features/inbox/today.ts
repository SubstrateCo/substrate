import { localDay } from "@substrate/contracts/notifications/inbox";

import { useEffect, useState } from "react";

/** The local day, as "2026-12-03". It changes just after each midnight while the view is open. */
export function useToday() {
  const [today, setToday] = useState(() => localDay(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const untilTomorrow = () => {
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 1, 0);
      timer = setTimeout(() => {
        setToday(localDay(new Date()));
        untilTomorrow();
      }, midnight.getTime() - now.getTime());
    };
    untilTomorrow();
    return () => clearTimeout(timer);
  }, []);
  return today;
}
