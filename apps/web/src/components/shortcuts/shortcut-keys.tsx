import { useFormatForDisplay, type Hotkey } from "@tanstack/react-hotkeys";

import { hotkeySteps, useShortcutLabel } from "@/components/shortcuts/use-shortcut";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { cn } from "cn";

export function ShortcutKeys({
  hotkey,
  labelled = false,
  className,
}: {
  hotkey: Hotkey;
  labelled?: boolean;
  className?: string;
}) {
  const format = useFormatForDisplay();
  const label = useShortcutLabel();
  return (
    <span className={cn("inline-flex shrink-0 whitespace-nowrap max-md:hidden", className)}>
      <KbdGroup
        aria-hidden={labelled ? undefined : "true"}
        aria-label={labelled ? label(hotkey) : undefined}
      >
        {hotkeySteps(hotkey).map((step, index) => (
          <Kbd key={index}>{format(step)}</Kbd>
        ))}
      </KbdGroup>
    </span>
  );
}
