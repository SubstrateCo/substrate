import { Platform, TextInput } from "react-native";

import { cn } from "@/lib/utils";

/** The web `Textarea` at phone width: at least 64dp, `rounded-lg`, `border-input`, 16px text. */
function Textarea({
  className,
  multiline = true,
  numberOfLines = Platform.select({ web: 2, native: 8 }), // On web, numberOfLines also determines initial height. On native, it determines the maximum height.
  placeholderClassName,
  ...props
}: React.ComponentProps<typeof TextInput> & React.RefAttributes<TextInput>) {
  return (
    <TextInput
      className={cn(
        "min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base font-normal text-foreground dark:bg-input/30",
        Platform.select({
          web: "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive field-sizing-content resize-y outline-none transition-[border-color,box-shadow] focus-visible:ring-[3px] disabled:cursor-not-allowed md:text-sm",
        }),
        props.editable === false && "bg-input/50 opacity-50 dark:bg-input/80",
        className,
      )}
      placeholderClassName={cn("text-muted-foreground", placeholderClassName)}
      multiline={multiline}
      numberOfLines={numberOfLines}
      textAlignVertical="top"
      {...props}
    />
  );
}

export { Textarea };
