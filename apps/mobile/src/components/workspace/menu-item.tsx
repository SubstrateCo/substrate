import { IconClassContext } from "@/components/ui/icon";
import { Pressable, type PressableProps } from "@/components/ui/pressable";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";

/**
 * The web `dropdownMenuItemVariants` (`apps/web/src/components/ui/dropdown-menu.tsx`) at phone
 * size (`pointer-coarse:min-h-11`). Focus becomes the pressed look. A disabled `workspace` item is
 * the current workspace: it keeps the accent look at full opacity.
 */
const menuItemVariants = cva("min-h-11 flex-row items-center rounded-md", {
  variants: {
    variant: {
      default: "gap-1.5 px-1.5 py-1 active:bg-accent",
      workspace: "gap-3 p-2 active:bg-accent",
    },
  },
  defaultVariants: { variant: "default" },
});

type MenuItemProps = PressableProps & VariantProps<typeof menuItemVariants>;

/** One row of a shell sheet that stands in for a web dropdown menu. */
export function MenuItem({ variant, disabled, className, ...props }: MenuItemProps) {
  const current = variant === "workspace" && disabled;
  return (
    <TextClassContext.Provider
      value={cn("text-sm text-foreground", current && "text-accent-foreground")}
    >
      <IconClassContext.Provider value="size-4">
        <Pressable
          role="menuitem"
          pressScale={false}
          disabled={disabled}
          className={cn(
            menuItemVariants({ variant }),
            disabled && !current && "opacity-50",
            current && "bg-accent",
            className,
          )}
          {...props}
        />
      </IconClassContext.Provider>
    </TextClassContext.Provider>
  );
}
