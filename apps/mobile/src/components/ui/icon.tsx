import * as React from "react";

import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import type { LucideIcon, LucideProps } from "lucide-react-native";
import { cssInterop } from "nativewind";

type IconProps = LucideProps & {
  as: LucideIcon;
} & React.RefAttributes<LucideIcon>;

/** The default icon size class inside a control, such as `size-4` in a web-sized `Button`. */
const IconClassContext = React.createContext<string | undefined>(undefined);

function IconImpl({ as: IconComponent, ...props }: IconProps) {
  return <IconComponent {...props} />;
}

cssInterop(IconImpl, {
  className: {
    target: "style",
    nativeStyleToProp: {
      height: "size",
      width: "size",
    },
  },
});

function Icon({ as: IconComponent, className, size = 14, ...props }: IconProps) {
  const textClass = React.useContext(TextClassContext);
  const iconClass = React.useContext(IconClassContext);
  return (
    <IconImpl
      as={IconComponent}
      className={cn("text-foreground", textClass, iconClass, className)}
      size={size}
      {...props}
    />
  );
}

export { Icon, IconClassContext };
