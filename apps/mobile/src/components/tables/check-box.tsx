import { View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react-native";

/** The web `Checkbox` look: a 16dp box, primary and checked when on. Its row is the control. */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <View
      className={cn(
        "size-4 items-center justify-center rounded-[4px] border",
        checked ? "border-primary bg-primary" : "border-input",
      )}
    >
      {checked ? <Icon as={Check} size={12} className="text-primary-foreground" /> : null}
    </View>
  );
}
