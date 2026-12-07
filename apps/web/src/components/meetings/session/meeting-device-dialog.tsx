import { resolveMediaDeviceId } from "@substrate/contracts/meetings/media/constraints";

import { useId } from "react";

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { useNow } from "@/hooks/timing/use-now";
import {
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
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Speaker routing is an optional browser capability.
  const outputSupported = typeof HTMLMediaElement.prototype.setSinkId === "function";
  const fields = [
    {
      kind: "audioinput",
      label: "Microphone",
      saved: preferences.microphoneId,
      onChange: (deviceId) => setMediaDevicePreference(userId, "microphoneId", deviceId),
    },
    {
      kind: "videoinput",
      label: "Camera",
      saved: preferences.cameraId,
      onChange: (deviceId) => setMediaDevicePreference(userId, "cameraId", deviceId),
    },
    {
      kind: "audiooutput",
      label: "Speaker",
      saved: preferences.speakerId,
      onChange: (deviceId) => setMediaDevicePreference(userId, "speakerId", deviceId),
    },
    {
      kind: "audiooutput",
      label: "Ring speaker",
      saved: ring.speakerId,
      onChange: (speakerId) => setRing({ speakerId }),
    },
  ] satisfies {
    kind: MediaDeviceKind;
    label: string;
    saved: string;
    onChange: (id: string) => void;
  }[];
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
            {fields.map(({ kind, label, saved, onChange }) => {
              const options = devices.filter((device) => device.kind === kind && device.deviceId);
              const resolved = resolveMediaDeviceId(saved, kind, devices);
              const unsupported = kind === "audiooutput" && !outputSupported;
              return (
                <Field key={label}>
                  <FieldLabel htmlFor={`${id}-${label.replaceAll(" ", "-")}`}>{label}</FieldLabel>
                  <Select
                    value={resolved || "system-default"}
                    onValueChange={(value) => onChange(value === "system-default" ? "" : value)}
                    disabled={unsupported}
                  >
                    <SelectTrigger id={`${id}-${label.replaceAll(" ", "-")}`} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="system-default">System default</SelectItem>
                      {options.map((device, index) => (
                        <SelectItem key={device.deviceId} value={device.deviceId}>
                          {device.label || `${label} ${index + 1}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {unsupported ? (
                    <FieldDescription>
                      Speaker selection is not available here. Use your system sound settings.
                    </FieldDescription>
                  ) : (
                    saved &&
                    !resolved && (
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
