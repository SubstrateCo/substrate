import type { CalendarProvider } from "@substrate/contracts/calendar";

import google from "./icons/google.svg";
import { Image } from "@/components/ui/image";
import { CalendarDays } from "lucide-react";

export function ProviderIcon({ provider }: { provider: CalendarProvider }) {
  if (provider === "google")
    return (
      <span className="block size-4 shrink-0">
        <Image src={google} aria-hidden="true" layout="fill" />
      </span>
    );
  return <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />;
}
