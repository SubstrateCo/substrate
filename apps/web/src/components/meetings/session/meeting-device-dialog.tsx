import { useId } from "react";

import { MeetingRingSoundNotice } from "@/components/meetings/ringing/meeting-ring-sound-notice";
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
import { resolveMediaDeviceId } from "@/lib/device-preferences/media";

export function MeetingDeviceDialog({
  devices,
  microphoneId,
  cameraId,
  speakerId,
  onMicrophone,
  onCamera,
  onSpeaker,
  onClose,
  ringVolume,
  ringSpeakerId,
  onRingVolume,
  onRingSpeaker,
  sounds,
}: {
  devices: MediaDeviceInfo[];
  microphoneId?: string;
  cameraId?: string;
  speakerId?: string;
  onMicrophone: (deviceId: string) => void;
  onCamera: (deviceId: string) => void;
  onSpeaker: (deviceId: string) => void;
  onClose: () => void;
  ringVolume: number;
  ringSpeakerId: string;
  onRingVolume: (volume: number) => void;
  onRingSpeaker: (deviceId: string) => void;
  sounds: MeetingSoundController;
}) {
  const id = useId();
  // oxlint-disable-next-line deslop/no-runtime-typeof -- Speaker routing is an optional browser capability.
  const outputSupported = typeof HTMLMediaElement.prototype.setSinkId === "function";
  const fields = [
    { kind: "audioinput", label: "Microphone", saved: microphoneId ?? "", onChange: onMicrophone },
    { kind: "videoinput", label: "Camera", saved: cameraId ?? "", onChange: onCamera },
    { kind: "audiooutput", label: "Speaker", saved: speakerId ?? "", onChange: onSpeaker },
    { kind: "audiooutput", label: "Ring speaker", saved: ringSpeakerId, onChange: onRingSpeaker },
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
              <FieldLabel htmlFor={`${id}-ring-volume`}>Ring volume · {ringVolume}%</FieldLabel>
              <Slider
                id={`${id}-ring-volume`}
                aria-label="Ring volume"
                value={[ringVolume]}
                onValueChange={([volume]) => onRingVolume(volume)}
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
