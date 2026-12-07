import * as React from "react";
import { Platform, StyleSheet } from "react-native";

import { useOverlayMotion, useSurfaceMotion } from "@/components/motion/surface";
import { buttonTextVariants, buttonVariants } from "@/components/ui/button-variants";
import {
  DialogBody,
  DialogCloseButton,
  DialogFooter,
  DialogHeader,
  dialogContentClass,
  dialogDescriptionClass,
  dialogTitleClass,
  useDialogFrame,
} from "@/components/ui/dialog";
import { NativeOnlyAnimatedView } from "@/components/ui/native-only-animated-view";
import { TextClassContext } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import * as AlertDialogPrimitive from "@rn-primitives/alert-dialog";
import { FullWindowOverlay as RNFullWindowOverlay } from "react-native-screens";

const AlertDialog = AlertDialogPrimitive.Root;

const AlertDialogPortal = AlertDialogPrimitive.Portal;

const FullWindowOverlay = Platform.OS === "ios" ? RNFullWindowOverlay : React.Fragment;

function AlertDialogOverlay({
  className,
  children,
  top,
  ...props
}: Omit<React.ComponentProps<typeof AlertDialogPrimitive.Overlay>, "asChild"> & {
  children?: React.ReactNode;
  top: number;
}) {
  const overlay = useOverlayMotion();
  const surface = useSurfaceMotion("dialog");
  return (
    <FullWindowOverlay>
      <AlertDialogPrimitive.Overlay
        className={cn(
          "absolute bottom-0 left-0 right-0 top-0 z-50 flex items-center justify-start bg-overlay",
          Platform.select({
            web: "animate-in fade-in-0 fixed",
          }),
          className,
        )}
        style={{ paddingTop: top }}
        {...props}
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
      </AlertDialogPrimitive.Overlay>
    </FullWindowOverlay>
  );
}

/** A confirmation, framed like the web `ConfirmDialog`, which is a `Dialog` with a close button. */
function AlertDialogContent({
  className,
  portalHost,
  style,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content> & {
  portalHost?: string;
  showCloseButton?: boolean;
}) {
  const frame = useDialogFrame();
  const { onOpenChange } = AlertDialogPrimitive.useRootContext();
  return (
    <AlertDialogPortal hostName={portalHost}>
      <AlertDialogOverlay top={frame.top}>
        <AlertDialogPrimitive.Content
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
        </AlertDialogPrimitive.Content>
      </AlertDialogOverlay>
    </AlertDialogPortal>
  );
}

/** Header, body and footer are the dialog's own, as the web confirm is a `Dialog`. */
const AlertDialogHeader = DialogHeader;
const AlertDialogBody = DialogBody;
const AlertDialogFooter = DialogFooter;

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      role="heading"
      aria-level={2}
      className={cn(dialogTitleClass, className)}
      {...props}
    />
  );
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      className={cn(dialogDescriptionClass, className)}
      {...props}
    />
  );
}

/** The web dialog's outline Cancel, 44dp high in the phone footer. */
function AlertDialogCancel({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) {
  return (
    <TextClassContext.Provider value={buttonTextVariants({ variant: "outline" })}>
      <AlertDialogPrimitive.Cancel
        className={cn(buttonVariants({ variant: "outline" }), "h-auto min-h-11", className)}
        {...props}
      />
    </TextClassContext.Provider>
  );
}

export {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
};
