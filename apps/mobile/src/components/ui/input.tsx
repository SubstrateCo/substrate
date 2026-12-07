import { Platform, TextInput } from "react-native";

import { cn } from "@/lib/utils";

/** The web `Input` at phone width: 32dp high, `rounded-lg`, `border-input`, 16px text. */
function Input({
  className,
  ...props
}: React.ComponentProps<typeof TextInput> & React.RefAttributes<TextInput>) {
  return (
    <TextInput
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base font-normal text-foreground dark:bg-input/30",
        props.editable === false &&
          cn(
            "bg-input/50 opacity-50 dark:bg-input/80",
            Platform.select({ web: "disabled:pointer-events-none disabled:cursor-not-allowed" }),
          ),
        Platform.select({
          web: cn(
            "placeholder:text-muted-foreground outline-none transition-[border-color,box-shadow] md:text-sm",
            "focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]",
            "aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
          ),
          native: "placeholder:text-muted-foreground",
        }),
        className,
      )}
      // Android pads text inputs and its font ascent by default, which would push 16px text
      // off-centre in a 32dp field.
      textAlignVertical="center"
      {...Platform.select({ android: { includeFontPadding: false } })}
      {...props}
    />
  );
}

export { Input };
