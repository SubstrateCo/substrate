import { useForm, useSelector } from "@tanstack/react-form";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { MediaTestSession } from "./media-test-session";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { SettingsPanel } from "@/components/layout/settings-page";
import {
  SettingsCard,
  SettingsFooter,
  SettingsNote,
  SettingsRow,
  SettingsSection,
  SettingsToggle,
} from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMediaDevices } from "@/hooks/use-media-devices";
import {
  mediaAudioConstraints,
  mediaDevicePreference,
  mediaInputConstraint,
  resolveMediaDeviceId,
  useMediaDevicePreferences,
} from "@/lib/device-preferences/media";
import type {
  MediaDevicePreferenceKind,
  MediaDevicePreferences,
} from "@/lib/device-preferences/media";
import { Mic, Volume2 } from "lucide-react";

const testDevices = {
  microphone: { preference: "microphoneId", kind: "audioinput" },
  camera: { preference: "cameraId", kind: "videoinput" },
  speaker: { preference: "speakerId", kind: "audiooutput" },
} as const;

type TestKind = "microphone" | "camera" | "speaker";

// oxlint-disable-next-line deslop/prefer-literal-union -- DOMException.name is an open platform string; unknown names use the generic message.
function mediaTestError(name: string) {
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Permission is blocked. Allow access in your system or app settings, then try again. You may need to restart the app.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "This device is not available. Connect a device or choose System default.";
  if (name === "NotReadableError" || name === "AbortError")
    return "This device could not start. It may be in use by another app.";
  return "The device test could not start. Check your device and try again.";
}

type TestState =
  | { status: "idle" }
  | { status: "active"; kind: TestKind; stream?: MediaStream }
  | { status: "error"; error: string };

function useMediaTest() {
  const resources = useRef(new MediaTestSession());
  const [state, setState] = useState<TestState>({ status: "idle" });
  const [level, setLevel] = useState(0);
  const stop = useCallback(() => {
    resources.current.stop();
    setState({ status: "idle" });
    setLevel(0);
  }, []);

  useEffect(() => {
    const session = resources.current;
    return () => session.stop();
  }, []);

  const start = async (kind: TestKind, deviceId: string, noiseSuppression: boolean) => {
    stop();
    const run = resources.current.begin();
    setState({ status: "active", kind });
    try {
      if (kind === "speaker") {
        const context = new AudioContext();
        run.own(() => void context.close());
        const destination = context.createMediaStreamDestination();
        const audio = new Audio();
        audio.srcObject = destination.stream;
        run.own(() => {
          audio.pause();
          audio.srcObject = null;
          destination.stream.getTracks().forEach((track) => track.stop());
        });
        // oxlint-disable-next-line deslop/no-runtime-typeof -- Output routing is an optional browser capability.
        if (typeof audio.setSinkId === "function") await audio.setSinkId(deviceId);
        if (!run.current()) return;
        const tone = context.createOscillator();
        const volume = context.createGain();
        volume.gain.value = 0.08;
        tone.connect(volume).connect(destination);
        tone.frequency.value = 440;
        tone.start();
        run.own(() => tone.stop());
        await context.resume();
        if (!run.current()) return;
        await audio.play();
        if (!run.current()) return;
        const timer = window.setTimeout(stop, 1000);
        run.own(() => window.clearTimeout(timer));
        return;
      }
      const media = await navigator.mediaDevices.getUserMedia(
        kind === "camera"
          ? { video: mediaInputConstraint(deviceId), audio: false }
          : { audio: mediaAudioConstraints(deviceId, noiseSuppression), video: false },
      );
      run.own(() => media.getTracks().forEach((track) => track.stop()));
      if (!run.current()) return;
      media.getTracks().forEach((track) => {
        track.addEventListener("ended", stop);
        run.own(() => track.removeEventListener("ended", stop));
      });
      if (kind === "camera") {
        setState({ status: "active", kind, stream: media });
      } else {
        const context = new AudioContext();
        run.own(() => void context.close());
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(media).connect(analyser);
        await context.resume();
        if (!run.current()) return;
        const samples = new Uint8Array(analyser.fftSize);
        // An object, not a reassigned variable, so the React Compiler can memoise the settings.
        const loop = { frame: 0 };
        const measure = () => {
          if (!run.current()) return;
          analyser.getByteTimeDomainData(samples);
          const power = samples.reduce((sum, sample) => sum + ((sample - 128) / 128) ** 2, 0);
          // Whole percent: a frame with the same level does not render the settings again.
          setLevel(Math.round(Math.min(100, Math.sqrt(power / samples.length) * 300)));
          loop.frame = requestAnimationFrame(measure);
        };
        measure();
        run.own(() => cancelAnimationFrame(loop.frame));
      }
    } catch (cause) {
      if (!run.current()) return;
      stop();
      setState({
        status: "error",
        error: mediaTestError(cause instanceof DOMException ? cause.name : ""),
      });
    }
  };

  return {
    active: state.status === "active" ? state.kind : null,
    stream: (state.status === "active" && state.stream) || null,
    error: state.status === "error" ? state.error : null,
    level,
    start,
    stop,
  };
}

const noDevicesListed = "No devices listed. Connect a device and allow access with a test.";

/** True when a row would only say that no devices of its kind are listed. */
function lacksDevices(kind: MediaDeviceKind, savedId: string, devices: MediaDeviceInfo[]) {
  if (savedId && !resolveMediaDeviceId(savedId, kind, devices)) return false;
  return !devices.some((device) => device.kind === kind && device.deviceId);
}

function MediaDeviceSelect({
  label,
  kind,
  savedId,
  devices,
  disabled,
  hideNoDevices,
  onChange,
  test,
  children,
}: {
  label: string;
  kind: MediaDeviceKind;
  savedId: string;
  devices: MediaDeviceInfo[];
  disabled?: boolean;
  /** The card states once that no devices are listed. */
  hideNoDevices?: boolean;
  onChange: (id: string) => void;
  test: ReactNode;
  children?: ReactNode;
}) {
  const available = devices.filter((device) => device.kind === kind && device.deviceId);
  const resolved = resolveMediaDeviceId(savedId, kind, devices);
  let description: string | undefined;
  if (disabled && kind === "audiooutput")
    description = "This app uses your system output. Change it in your system sound settings.";
  else if (disabled) description = "Media devices are unavailable in this app environment.";
  else if (savedId && !resolved)
    description = "Saved device unavailable. Using System default until it reconnects.";
  else if (available.length === 0 && !hideNoDevices) description = noDevicesListed;
  return (
    <SettingsRow
      label={label}
      description={description}
      control={
        <>
          <Select
            value={resolved || "system-default"}
            disabled={disabled}
            onValueChange={(value) => onChange(value === "system-default" ? "" : value)}
          >
            <SelectTrigger aria-label={label} className="w-56 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system-default">System default</SelectItem>
              {available
                .filter((device) => device.deviceId !== "default")
                .map((device, index) => (
                  <SelectItem key={device.deviceId} value={device.deviceId}>
                    {device.label || `${label} ${index + 1}`}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {test}
        </>
      }
    >
      {children}
    </SettingsRow>
  );
}

export function MediaSettings({ userId }: { userId: string }) {
  const saved = useMediaDevicePreferences(userId);
  // An untouched form follows the saved choices; reset() returns it to that state.
  const form = useForm({ defaultValues: saved });
  const current = useSelector(form.store, (state) => state.values);
  const keys: (keyof MediaDevicePreferences)[] = [
    "microphoneId",
    "speakerId",
    "cameraId",
    "noiseSuppression",
  ];
  const dirty = keys.some((key) => saved[key] !== current[key]);
  const { devices, error: deviceError, refresh } = useMediaDevices();
  const video = useRef<HTMLVideoElement>(null);
  const test = useMediaTest();
  const { stop } = test;
  const supported = typeof navigator !== "undefined" && Boolean(navigator.mediaDevices);
  const outputSupported =
    typeof HTMLMediaElement !== "undefined" &&
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Output routing is an optional browser capability.
    typeof HTMLMediaElement.prototype.setSinkId === "function";
  const rows: { kind: MediaDeviceKind; savedId: string; disabled: boolean }[] = [
    { kind: "audioinput", savedId: current.microphoneId, disabled: !supported },
    { kind: "audiooutput", savedId: current.speakerId, disabled: !outputSupported },
    { kind: "videoinput", savedId: current.cameraId, disabled: !supported },
  ];
  const enabledRows = rows.filter((row) => !row.disabled);
  // One fact for the whole card: say it once instead of under each row.
  const noDevicesInCard =
    enabledRows.length > 1 &&
    enabledRows.every((row) => lacksDevices(row.kind, row.savedId, devices));

  useEffect(() => mediaDevicePreference(userId).subscribe(stop), [userId, stop]);
  useEffect(() => {
    const element = video.current;
    if (element) element.srcObject = test.stream;
    return () => {
      if (element) element.srcObject = null;
    };
  }, [test.stream]);

  const change = (key: MediaDevicePreferenceKind, deviceId: string) => {
    stop();
    form.setFieldValue(key, deviceId);
  };
  const start = async (kind: TestKind) => {
    const device = testDevices[kind];
    await test.start(
      kind,
      resolveMediaDeviceId(current[device.preference], device.kind, devices),
      current.noiseSuppression,
    );
    void refresh().catch(() => {});
  };
  const controls = (kind: TestKind, label: string) => {
    const active = test.active === kind;
    const noun = kind === "camera" ? "preview" : `${kind} test`;
    return (
      <Button
        type="button"
        variant="outline"
        className="w-20"
        disabled={!supported}
        aria-label={active ? `Stop ${noun}` : `${label} ${kind}`}
        onClick={() => (active ? stop() : void start(kind))}
      >
        {active ? "Stop" : label}
      </Button>
    );
  };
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
          label="Microphone, speaker, and camera"
          footer={
            dirty && (
              <SettingsFooter
                dirty={dirty}
                onDiscard={() => {
                  stop();
                  form.reset();
                }}
                onSave={() => {
                  mediaDevicePreference(userId).write(current);
                  form.reset(current);
                }}
              />
            )
          }
        >
          <div className="min-w-0">
            <MediaDeviceSelect
              label="Microphone"
              kind="audioinput"
              savedId={current.microphoneId}
              devices={devices}
              disabled={!supported}
              hideNoDevices={noDevicesInCard}
              onChange={(id) => change("microphoneId", id)}
              test={controls("microphone", "Test")}
            >
              {test.active === "microphone" && (
                <div className="grid gap-2">
                  <div className="flex max-w-sm items-center gap-2 text-muted-foreground">
                    <Mic aria-hidden="true" className="size-4 shrink-0" />
                    <Progress aria-label="Microphone level" value={test.level} className="h-2" />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Speak to check your microphone. Your voice is not played back or recorded.
                  </p>
                </div>
              )}
            </MediaDeviceSelect>
            <SettingsToggle
              id="media-noise-suppression"
              label="Noise suppression"
              description="Reduce background noise when your microphone supports it."
              checked={current.noiseSuppression}
              onCheckedChange={(value) => {
                stop();
                form.setFieldValue("noiseSuppression", value);
              }}
            />
            <MediaDeviceSelect
              label="Speaker"
              kind="audiooutput"
              savedId={current.speakerId}
              devices={devices}
              disabled={!outputSupported}
              hideNoDevices={noDevicesInCard}
              onChange={(id) => change("speakerId", id)}
              test={controls("speaker", "Test")}
            >
              {test.active === "speaker" && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Volume2 aria-hidden="true" className="size-4 shrink-0" />
                  Playing a test tone.
                </p>
              )}
            </MediaDeviceSelect>
            <MediaDeviceSelect
              label="Camera"
              kind="videoinput"
              savedId={current.cameraId}
              devices={devices}
              disabled={!supported}
              hideNoDevices={noDevicesInCard}
              onChange={(id) => change("cameraId", id)}
              test={controls("camera", "Preview")}
            >
              {test.stream && (
                <video
                  ref={video}
                  autoPlay
                  playsInline
                  muted
                  aria-label="Camera preview"
                  className="w-full max-w-sm -scale-x-100 rounded-lg bg-inset"
                />
              )}
            </MediaDeviceSelect>
          </div>
          {noDevicesInCard && <SettingsNote>{noDevicesListed}</SettingsNote>}
          {test.error && (
            <p role="alert" className="px-3 text-sm text-destructive">
              {test.error}
            </p>
          )}
        </SettingsCard>
      </SettingsSection>
    </SettingsPanel>
  );
}
