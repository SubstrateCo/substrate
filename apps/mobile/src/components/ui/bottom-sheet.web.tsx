import * as React from "react";
import { FlatList, ScrollView, View } from "react-native";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
      <DialogContent className="max-h-[88%]">{children}</DialogContent>
    </Dialog>
  );
}

function BottomSheetHeader({ className, ...props }: React.ComponentProps<typeof View>) {
  return <DialogHeader className={className} {...props} />;
}

const BottomSheetTitle = DialogTitle;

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
