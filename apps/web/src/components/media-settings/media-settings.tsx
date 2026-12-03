import { useCallback, useEffect, useRef, useState } from "react";

import { MediaDeviceSelect } from "./media-device-select";
import { useMediaTest } from "./use-media-test";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved-changes-guard";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsFooter,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  mediaDevicePreference,
  resolveMediaDeviceId,
  useMediaDevicePreferences,
} from "@/lib/device-preferences/media";
import type { MediaDevicePreferences } from "@/lib/device-preferences/media";

const testDevices = {
  microphone: { preference: "microphoneId", kind: "audioinput" },
  camera: { preference: "cameraId", kind: "videoinput" },
  speaker: { preference: "speakerId", kind: "audiooutput" },
} as const;

export function MediaSettings({ userId }: { userId: string }) {
  const saved = useMediaDevicePreferences(userId);
  const [draft, setDraft] = useState<MediaDevicePreferences | null>(null);
  const current = draft ?? saved;
  const keys: (keyof MediaDevicePreferences)[] = [
    "microphoneId",
    "speakerId",
    "cameraId",
    "noiseSuppression",
  ];
  const dirty = keys.some((key) => saved[key] !== current[key]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceError, setDeviceError] = useState(false);
  const mounted = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const test = useMediaTest();
  const { stop } = test;
  const supported = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices);
  const outputSupported =
    typeof HTMLMediaElement !== "undefined" &&
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Output routing is an optional browser capability.
    typeof HTMLMediaElement.prototype.setSinkId === "function";

  const refresh = useCallback(async () => {
    try {
      const listed = await navigator.mediaDevices.enumerateDevices();
      if (!mounted.current) return;
      setDevices(listed);
      setDeviceError(false);
    } catch {
      if (mounted.current) setDeviceError(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!supported)
      return () => {
        mounted.current = false;
      };
    // oxlint-disable-next-line react/set-state-in-effect -- Enumerate external hardware asynchronously; this does not start capture.
    void refresh();
    const changed = () => {
      void refresh();
    };
    navigator.mediaDevices.addEventListener("devicechange", changed);
    return () => {
      mounted.current = false;
      navigator.mediaDevices.removeEventListener("devicechange", changed);
    };
  }, [refresh, supported]);

  useEffect(() => mediaDevicePreference(userId).subscribe(stop), [userId, stop]);
  useEffect(() => {
    const element = video.current;
    if (element) element.srcObject = test.stream;
    return () => {
      if (element) element.srcObject = null;
    };
  }, [test.stream]);

  const change = <K extends keyof MediaDevicePreferences>(
    key: K,
    value: MediaDevicePreferences[K],
  ) => {
    stop();
    setDraft({ ...current, [key]: value });
  };
  const start = async (kind: "microphone" | "camera" | "speaker") => {
    const device = testDevices[kind];
    await test.start(
      kind,
      resolveMediaDeviceId(current[device.preference], device.kind, devices),
      current.noiseSuppression,
    );
    if (mounted.current) void refresh();
  };
  const controls = (kind: "microphone" | "camera" | "speaker", label: string) => (
    <Button
      type="button"
      variant="outline"
      disabled={!supported}
      onClick={() => (test.active === kind ? stop() : void start(kind))}
    >
      {test.active === kind ? `Stop ${kind === "camera" ? "preview" : `${kind} test`}` : label}
    </Button>
  );
  return (
    <SettingsPanel
      title="Audio & video"
      description="Device choices are saved for your account on this device only."
    >
      <UnsavedChangesGuard
        dirty={dirty}
        name="Audio & video"
        description="Your device choices are not saved."
      />
      <SettingsSection
        title="Devices"
        description="Test device choices here. Save to apply them to current and future meetings."
      >
        {!supported && (
          <p role="status" className="text-sm text-muted-foreground">
            Media devices are unavailable in this app environment.
          </p>
        )}
        {deviceError && (
          <p role="status" className="text-sm text-muted-foreground">
            Could not list devices. Check system permissions, then run a test to try again.
          </p>
        )}
        <SettingsCard
          title="Microphone, speaker, and camera"
          footer={
            <SettingsFooter
              dirty={dirty}
              onDiscard={() => {
                stop();
                setDraft(null);
              }}
              onSave={() => {
                mediaDevicePreference(userId).write(current);
                setDraft(null);
              }}
            />
          }
        >
          <MediaDeviceSelect
            label="Microphone"
            kind="audioinput"
            savedId={current.microphoneId}
            devices={devices}
            disabled={!supported}
            onChange={(id) => change("microphoneId", id)}
          />
          <div className="grid gap-2">
            <div>{controls("microphone", "Test microphone")}</div>
            {test.active === "microphone" && (
              <>
                <p className="text-sm text-muted-foreground">
                  Speak to check your microphone. Your voice is not played back or recorded.
                </p>
                <Progress aria-label="Microphone level" value={test.level} />
              </>
            )}
          </div>
          <SettingsToggle
            id="media-noise-suppression"
            label="Noise suppression"
            description="Reduce background noise when your microphone supports it."
            checked={current.noiseSuppression}
            onCheckedChange={(value) => change("noiseSuppression", value)}
          />
          <MediaDeviceSelect
            label="Speaker"
            kind="audiooutput"
            savedId={current.speakerId}
            devices={devices}
            disabled={!outputSupported}
            onChange={(id) => change("speakerId", id)}
          />
          <div>{controls("speaker", "Test speaker")}</div>
          <MediaDeviceSelect
            label="Camera"
            kind="videoinput"
            savedId={current.cameraId}
            devices={devices}
            disabled={!supported}
            onChange={(id) => change("cameraId", id)}
          />
          <div>{controls("camera", "Preview camera")}</div>
          {test.stream && (
            <video
              ref={video}
              autoPlay
              playsInline
              muted
              aria-label="Camera preview"
              className="aspect-video w-full max-w-lg rounded-lg bg-inset object-contain"
            />
          )}
          {test.error && (
            <p role="alert" className="text-sm text-destructive">
              {test.error}
            </p>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsPanel>
  );
}
