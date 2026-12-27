import { useFormatForDisplay, type Hotkey } from "@tanstack/react-hotkeys";

import { hotkeySteps } from "@/components/shortcuts/use-shortcut";
import { Kbd, KbdGroup } from "@/components/ui/kbd";

export function ShortcutKeys({ hotkey }: { hotkey: Hotkey }) {
  const format = useFormatForDisplay();
  return (
    <span className="inline-flex shrink-0 whitespace-nowrap max-md:hidden">
      <KbdGroup aria-hidden="true">
        {hotkeySteps(hotkey).map((step, index) => (
          <Kbd key={index}>{format(step)}</Kbd>
        ))}
      </KbdGroup>
    </span>
  );
}
