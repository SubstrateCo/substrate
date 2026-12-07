import * as React from "react";
import { FlatList, ScrollView, View } from "react-native";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/** The web preview has no native sheet; it shows the same content in a centered dialog. */
const BottomSheetScrollView = ScrollView;
const BottomSheetFlatList = FlatList;

type BottomSheetHandle = { close: (afterClose?: () => void) => void };

type BottomSheetProps = {
  ref?: React.Ref<BottomSheetHandle>;
  onClose: () => void;
  dismissible?: boolean;
  onDismissAttempt?: () => void;
  snapPoints?: (string | number)[];
  testID?: string;
  children: React.ReactNode;
};

function BottomSheet({
  ref,
  onClose,
  dismissible = true,
  onDismissAttempt,
  children,
}: BottomSheetProps) {
  React.useImperativeHandle(ref, () => ({
    close: (afterClose) => {
      onClose();
      afterClose?.();
    },
  }));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (dismissible) onClose();
        else onDismissAttempt?.();
      }}
    >
      <DialogContent className="max-h-[88%] w-full gap-0 p-0">{children}</DialogContent>
    </Dialog>
  );
}

function BottomSheetHeader({ className, ...props }: React.ComponentProps<typeof View>) {
  return <DialogHeader className={cn("px-5 pb-3 pt-5 text-left", className)} {...props} />;
}

function BottomSheetTitle({ className, ...props }: React.ComponentProps<typeof DialogTitle>) {
  return <DialogTitle className={cn("pr-8 text-base", className)} {...props} />;
}

const BottomSheetDescription = DialogDescription;

export {
  BottomSheet,
  BottomSheetDescription,
  BottomSheetFlatList,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
};
export type { BottomSheetHandle, BottomSheetProps };
