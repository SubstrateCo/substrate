import { useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

/** Counts down to `deadline` once a second. */
function useSecondsLeft(deadline: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((deadline - now) / 1_000));
}

/** Asks whether the person is still there before an idle call ends. It cannot be dismissed. */
export function MeetingIdleDialog({
  deadline,
  onStay,
  onLeave,
}: {
  deadline: number;
  onStay: () => void;
  onLeave: () => void;
}) {
  const seconds = useSecondsLeft(deadline);
  return (
    <AlertDialog open onOpenChange={() => undefined}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Are you still there?</AlertDialogTitle>
          <AlertDialogDescription>
            {`Nobody has spoken for a while. You will leave the meeting in ${seconds} seconds unless you choose to stay.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onPress={onLeave}>
            <Text>Leave</Text>
          </Button>
          <Button onPress={onStay}>
            <Text>Stay in meeting</Text>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
