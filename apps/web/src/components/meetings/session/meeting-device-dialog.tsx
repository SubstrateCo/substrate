import { useId, type ReactNode } from "react";

import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { MediaDeviceSelect } from "@/components/media-settings/media-device-select";
import { MeetingRingSoundNotice } from "@/components/meetings/ringing/meeting-ring-inbox";
import type { MeetingSoundController } from "@/components/meetings/sounds";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Slider } from "@/components/ui/slider";
import { useNow } from "@/hooks/timing/use-now";
import {
  mediaDeviceChoices,
  resolveMediaDeviceId,
  setMediaDevicePreference,
  useMediaDevicePreferences,
} from "@/lib/device-preferences/media";
import {
  meetingRingPreference,
  useMeetingRingPreferences,
} from "@/lib/device-preferences/meeting-ring";

const preventDismiss = (event: Event) => event.preventDefault();

export function MeetingDialog({
  title,
  description,
  size,
  onClose,
  footer,
  children,
}: {
  title: string;
  description: ReactNode;
  size?: "lg";
  onClose?: () => void;
  footer: ReactNode;
  children?: ReactNode;
}) {
  const modal = onClose ? modalDialogProps({ onClose }) : null;
  const contentProps = modal?.content ?? {
    showCloseButton: false,
    onEscapeKeyDown: preventDismiss,
    onInteractOutside: preventDismiss,
  };
  return (
    <Dialog {...(modal ? modal.root : { open: true })}>
      <DialogContent size={size} {...contentProps}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children && <DialogBody>{children}</DialogBody>}
        <DialogFooter>{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MeetingIdleDialog({
  deadline,
  onStay,
  onLeave,
}: {
  deadline: number;
  onStay: () => void;
  onLeave: () => void;
}) {
  const seconds = Math.max(0, Math.ceil((deadline - useNow(true)) / 1_000));
  return (
    <MeetingDialog
      title="Are you still there?"
      description={`Nobody has spoken for a while. You will leave the meeting in ${seconds} seconds unless you choose to stay.`}
      footer={
        <>
          <Button variant="outline" onClick={onLeave}>
            Leave
          </Button>
          <Button onClick={onStay}>Stay in meeting</Button>
        </>
      }
    />
  );
}

export function MeetingDeviceDialog({
  userId,
  devices,
  sounds,
  onClose,
}: {
  userId: string;
  devices: MediaDeviceInfo[];
  sounds: MeetingSoundController;
  onClose: () => void;
}) {
  const id = useId();
  const preferences = useMediaDevicePreferences(userId);
  const ring = useMeetingRingPreferences(userId);
  const setRing = (patch: Partial<typeof ring>) => {
    const pref = meetingRingPreference(userId);
    pref.write({ ...pref.read(), ...patch });
  };
  const { microphone, camera, speaker } = mediaDeviceChoices(preferences, devices);
  const ringSpeakerId = resolveMediaDeviceId(ring.speakerId, "audiooutput", devices);
  const choices = [
    ...[microphone, camera, speaker].map((c) => ({
      ...c,
      onChange: (deviceId: string) => setMediaDevicePreference(userId, c.preference, deviceId),
    })),
    {
      ...speaker,
      label: "Ring speaker",
      value: ringSpeakerId,
      missing: Boolean(ring.speakerId && !ringSpeakerId),
      onChange: (speakerId: string) => setRing({ speakerId }),
    },
  ];
  return (
    <MeetingDialog
      title="Device settings"
      description="Changes apply now and are saved as your defaults on this device."
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="flex flex-col gap-4">
        {choices.map((choice) => {
          const fieldId = `${id}-${choice.label.replaceAll(" ", "-")}`;
          let note: string | null = null;
          if (choice.disabled)
            note = "Speaker selection is not available here. Use your system sound settings.";
          else if (choice.missing)
            note = "Your saved device is unavailable. Using the system default until it returns.";
          return (
            <Field key={choice.label}>
              <FieldLabel htmlFor={fieldId}>{choice.label}</FieldLabel>
              <MediaDeviceSelect
                choice={choice}
                meetingFieldId={fieldId}
                onChange={choice.onChange}
              />
              {note && <FieldDescription>{note}</FieldDescription>}
            </Field>
          );
        })}
        <Field>
          <FieldLabel htmlFor={`${id}-ring-volume`}>Ring volume · {ring.volume}%</FieldLabel>
          <Slider
            id={`${id}-ring-volume`}
            aria-label="Ring volume"
            value={[ring.volume]}
            onValueChange={([volume]) => setRing({ volume })}
            min={0}
            max={100}
            step={5}
          />
          <FieldDescription>
            Call alerts use the ring speaker. Voices use the speaker above.
          </FieldDescription>
        </Field>
        <Button variant="outline" onClick={() => void sounds.testRing()}>
          Test ring
        </Button>
        <MeetingRingSoundNotice sounds={sounds} />
      </div>
    </MeetingDialog>
  );
}
