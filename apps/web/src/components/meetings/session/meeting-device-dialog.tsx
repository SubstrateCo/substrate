import { useId } from "react";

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
  resolveMediaDeviceId,
  mediaDeviceChoices,
  setMediaDevicePreference,
  useMediaDevicePreferences,
} from "@/lib/device-preferences/media";
import {
  meetingRingPreference,
  useMeetingRingPreferences,
} from "@/lib/device-preferences/meeting-ring";

export function MeetingIdleDialog({
  deadline,
  onStay,
  onLeave,
}: {
  deadline: number;
  onStay: () => void;
  onLeave: () => void;
}) {
  const now = useNow(true);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1_000));
  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Are you still there?</DialogTitle>
          <DialogDescription>
            Nobody has spoken for a while. You will leave the meeting in {seconds} seconds unless
            you choose to stay.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onLeave}>
            Leave
          </Button>
          <Button onClick={onStay}>Stay in meeting</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
    const preference = meetingRingPreference(userId);
    preference.write({ ...preference.read(), ...patch });
  };
  const { microphone, camera, speaker } = mediaDeviceChoices(preferences, devices);
  const value = resolveMediaDeviceId(ring.speakerId, "audiooutput", devices);
  const ringSpeaker = {
    ...speaker,
    label: "Ring speaker",
    value,
    missing: Boolean(ring.speakerId && !value),
    onChange: (speakerId: string) => setRing({ speakerId }),
  };
  const fields = [microphone, camera, speaker].map((choice) => ({
    ...choice,
    onChange: (deviceId: string) => setMediaDevicePreference(userId, choice.preference, deviceId),
  }));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Device settings</DialogTitle>
          <DialogDescription>
            Changes apply now and are saved as your defaults on this device.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-4">
            {[...fields, ringSpeaker].map((choice) => {
              const fieldId = `${id}-${choice.label.replaceAll(" ", "-")}`;
              return (
                <Field key={choice.label}>
                  <FieldLabel htmlFor={fieldId}>{choice.label}</FieldLabel>
                  <MediaDeviceSelect
                    choice={choice}
                    meetingFieldId={fieldId}
                    onChange={choice.onChange}
                  />
                  {choice.disabled ? (
                    <FieldDescription>
                      Speaker selection is not available here. Use your system sound settings.
                    </FieldDescription>
                  ) : (
                    choice.missing && (
                      <FieldDescription>
                        Your saved device is unavailable. Using the system default until it returns.
                      </FieldDescription>
                    )
                  )}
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
            <Button
              variant="outline"
              onClick={() => {
                void sounds.testRing();
              }}
            >
              Test ring
            </Button>
            <MeetingRingSoundNotice sounds={sounds} />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
