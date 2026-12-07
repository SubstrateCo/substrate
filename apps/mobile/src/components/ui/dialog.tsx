import * as React from "react";
import {
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
  type GestureResponderEvent,
  type ViewProps,
} from "react-native";

import { useOverlayMotion, useSurfaceMotion } from "@/components/motion/surface";
import { Button, ButtonFrameContext } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { NativeOnlyAnimatedView } from "@/components/ui/native-only-animated-view";
import { cn } from "@/lib/utils";
import * as DialogPrimitive from "@rn-primitives/dialog";
import { X } from "lucide-react-native";
import { FullWindowOverlay as RNFullWindowOverlay } from "react-native-screens";

const Dialog = DialogPrimitive.Root;

const DialogPortal = DialogPrimitive.Portal;

const FullWindowOverlay = Platform.OS === "ios" ? RNFullWindowOverlay : React.Fragment;

/** The web dialog sits `min(12dvh, 6rem)` from the top, not centred, and keeps 1rem below. */
function useDialogFrame() {
  const { height, width } = useWindowDimensions();
  const top = Math.min(height * 0.12, 96);
  return {
    top,
    style: { width: Math.min(width - 32, 512), maxWidth: width - 32, maxHeight: height - top - 16 },
  };
}

/** The web `DialogContent` frame: `rounded-xl border bg-popover shadow-floating`, no padding. */
const dialogContentClass =
  "z-50 mx-auto flex w-full flex-col rounded-xl border border-border bg-popover shadow-lg";

/** The web phone close button: a ghost `icon-sm` grown to 44dp, 8dp from the corner. */
function DialogCloseButton({ onPress }: { onPress: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onPress={onPress}
      accessibilityLabel="Close"
      className="absolute right-2 top-2 size-11"
    >
      <Icon as={X} className="text-foreground" />
    </Button>
  );
}

function DialogOverlay({
  className,
  children,
  onPress,
  top,
  ...props
}: Omit<React.ComponentProps<typeof DialogPrimitive.Overlay>, "asChild"> & {
  children?: React.ReactNode;
  top: number;
}) {
  const { onOpenChange } = DialogPrimitive.useRootContext();
  const overlay = useOverlayMotion();
  const surface = useSurfaceMotion("dialog");

  function onOverlayPress(event: GestureResponderEvent) {
    onPress?.(event);
    if (event.target === event.currentTarget && !event.isDefaultPrevented()) {
      onOpenChange(false);
    }
  }

  return (
    <FullWindowOverlay>
      <DialogPrimitive.Overlay
        className={cn(
          "absolute bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-start bg-overlay",
          Platform.select({
            web: "animate-in fade-in-0 fixed cursor-default [&>*]:cursor-auto",
          }),
          className,
        )}
        style={{ paddingTop: top }}
        {...props}
        onPress={Platform.select({ web: onOverlayPress, native: onPress })}
        asChild={Platform.OS !== "web"}
      >
        <NativeOnlyAnimatedView
          entering={overlay.entering}
          exiting={overlay.exiting}
          as="Pressable"
        >
          <NativeOnlyAnimatedView entering={surface.entering} exiting={surface.exiting}>
            <>{children}</>
          </NativeOnlyAnimatedView>
        </NativeOnlyAnimatedView>
      </DialogPrimitive.Overlay>
    </FullWindowOverlay>
  );
}

function DialogContent({
  className,
  portalHost,
  children,
  style,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  portalHost?: string;
  showCloseButton?: boolean;
}) {
  const frame = useDialogFrame();
  const { onOpenChange } = DialogPrimitive.useRootContext();
  return (
    <DialogPortal hostName={portalHost}>
      <DialogOverlay top={frame.top}>
        <DialogPrimitive.Content
          testID="dialog-content"
          className={cn(
            dialogContentClass,
            Platform.select({
              web: "animate-in fade-in-0 zoom-in-[0.97] duration-200",
            }),
            className,
          )}
          style={StyleSheet.flatten([frame.style, style])}
          {...props}
        >
          <>{children}</>
          {showCloseButton ? <DialogCloseButton onPress={() => onOpenChange(false)} /> : null}
        </DialogPrimitive.Content>
      </DialogOverlay>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: ViewProps) {
  return <View className={cn("shrink-0 flex-col gap-1.5 px-4 pb-3 pt-4", className)} {...props} />;
}

/** The web `DialogBody`: the padded content between the header and the footer. */
function DialogBody({ className, ...props }: ViewProps) {
  return <View className={cn("min-h-0 shrink gap-4 px-4 pb-4", className)} {...props} />;
}

/** The web phone footer: stacked actions on the inset ground, each at least 44dp high. */
function DialogFooter({ className, ...props }: ViewProps) {
  return (
    <ButtonFrameContext.Provider value="h-auto min-h-11">
      <View
        className={cn(
          "shrink-0 flex-col-reverse gap-2 rounded-b-xl border-t border-border bg-inset px-4 py-3",
          className,
        )}
        {...props}
      />
    </ButtonFrameContext.Provider>
  );
}

const dialogTitleClass = cn(
  "pr-11 text-base font-medium text-foreground",
  Platform.select({ web: "leading-snug", native: "leading-[22px]" }),
);

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      role="heading"
      aria-level={2}
      className={cn(dialogTitleClass, className)}
      {...props}
    />
  );
}

const dialogDescriptionClass = "text-sm font-normal text-muted-foreground";

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description className={cn(dialogDescriptionClass, className)} {...props} />
  );
}

export {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  dialogContentClass,
  dialogDescriptionClass,
  dialogTitleClass,
  useDialogFrame,
};
