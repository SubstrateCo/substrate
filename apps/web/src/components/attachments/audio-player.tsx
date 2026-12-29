import { useCallback, useId, useRef, useState, type ReactNode } from "react";

import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "cn";
import { Pause, Play } from "lucide-react";
import { toast } from "sonner";

const speeds = [1, 1.25, 1.5, 2];

// A decorative seek track. Keep metadata-only loading even in long conversations.
const bars = [
  6, 10, 4, 14, 26, 17, 8, 3, 6, 12, 8, 4, 2, 5, 12, 20, 14, 22, 9, 4, 3, 8, 12, 6, 4, 9, 17, 24,
  14, 8, 3, 5,
];
const waveform = bars.map((height, i) => `M${i * 5 + 2.5} ${16 - height / 2}v${height}`).join("");

function VoiceTrack({ progress }: { progress: number }) {
  const id = useId();
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full">
      <pattern id={id} patternUnits="userSpaceOnUse" width={bars.length * 5} height="32">
        <path d={waveform} stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </pattern>
      <mask id={`${id}-bars`} className="mask-type-alpha">
        <rect width="100%" height="100%" fill={`url(#${id})`} />
      </mask>
      <g mask={`url(#${id}-bars)`}>
        <rect width="100%" height="100%" className="fill-muted-foreground/80" />
        <rect width={`${progress * 100}%`} height="100%" className="fill-primary" />
      </g>
    </svg>
  );
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export function AudioPlayer({
  src,
  filename,
  autoPlay,
  voiceNote,
  onError,
}: {
  src: string;
  filename: string;
  autoPlay?: boolean;
  voiceNote?: boolean;
  onError: () => void;
}) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const discoveringDuration = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const attach = useCallback(
    (element: HTMLAudioElement | null) => {
      audio.current = element;
      if (!element) return;
      if (!element.hasAttribute("src")) element.src = src;
      return () => {
        audio.current = null;
        discoveringDuration.current = false;
        element.pause();
        element.removeAttribute("src");
        element.load();
      };
    },
    [src],
  );
  const readTime = (element: HTMLAudioElement) => {
    if (discoveringDuration.current) return;
    setPosition(element.currentTime);
    if (Number.isFinite(element.duration)) setDuration(element.duration);
  };
  const loaded = (element: HTMLAudioElement) => {
    if (Number.isFinite(element.duration) || autoPlay) {
      readTime(element);
      return;
    }
    // MediaRecorder's WebM header has no duration. Seeking to the end lets the media
    // decoder discover it without decoding the file a second time in Web Audio.
    discoveringDuration.current = true;
    try {
      element.currentTime = Number.MAX_SAFE_INTEGER;
    } catch {
      discoveringDuration.current = false;
    }
  };
  async function toggle() {
    const element = audio.current;
    if (!element) return;
    if (discoveringDuration.current) {
      discoveringDuration.current = false;
      element.currentTime = 0;
    }
    if (!element.paused) {
      element.pause();
      return;
    }
    if (element.ended) element.currentTime = 0;
    setWaiting(true);
    try {
      await element.play();
    } catch {
      if (audio.current === element)
        toast.error("Could not play this audio. Try again or download the file.");
    }
    if (audio.current === element) setWaiting(false);
  }
  let playIcon: ReactNode;
  if (waiting) playIcon = <Spinner />;
  else if (playing) playIcon = <Pause aria-hidden="true" />;
  else playIcon = <Play aria-hidden="true" />;
  const playLabel = `${playing ? "Pause" : "Play"} ${filename}`;
  return (
    <div
      role="group"
      aria-label={`Audio player ${filename}`}
      className="@container flex min-w-0 items-center gap-2 py-1"
    >
      <audio
        ref={attach}
        src={src}
        preload="metadata"
        autoPlay={autoPlay}
        aria-label={filename}
        hidden
        onError={onError}
        onLoadedMetadata={(event) => loaded(event.currentTarget)}
        onSeeked={(event) => {
          const element = event.currentTarget;
          if (discoveringDuration.current) {
            discoveringDuration.current = false;
            const end = Number.isFinite(element.duration) ? element.duration : element.currentTime;
            if (Number.isFinite(end) && end < Number.MAX_SAFE_INTEGER) setDuration(end);
            element.currentTime = 0;
            setPosition(0);
          } else readTime(element);
        }}
        onDurationChange={(event) => readTime(event.currentTarget)}
        onTimeUpdate={(event) => readTime(event.currentTarget)}
        onPlay={() => setPlaying(true)}
        onPlaying={() => {
          setPlaying(true);
          setWaiting(false);
        }}
        onWaiting={() => setWaiting(true)}
        onPause={() => {
          setPlaying(false);
          setWaiting(false);
        }}
        onEnded={(event) => {
          setPlaying(false);
          setWaiting(false);
          if (!Number.isFinite(event.currentTarget.duration))
            setDuration(event.currentTarget.currentTime);
          readTime(event.currentTarget);
        }}
      />
      <div
        className={
          voiceNote
            ? "flex shrink-0 overflow-hidden rounded-full focus-within:ring-2 focus-within:ring-ring"
            : "contents"
        }
      >
        <ActionTooltip label={playLabel}>
          <Button
            type="button"
            variant={voiceNote ? "default" : "accent"}
            size="icon"
            aria-label={playLabel}
            aria-busy={waiting}
            onClick={() => void toggle()}
          >
            {voiceNote ? <span className="[&_svg]:fill-current">{playIcon}</span> : playIcon}
          </Button>
        </ActionTooltip>
      </div>
      <div
        className={cn(
          "flex h-8 min-w-0 flex-1 items-center",
          voiceNote ? "relative rounded-sm focus-within:ring-2 focus-within:ring-ring" : "px-1",
        )}
      >
        {voiceNote && <VoiceTrack progress={duration ? Math.min(position / duration, 1) : 0} />}
        <div className={voiceNote ? "flex size-full cursor-pointer opacity-0" : "w-full"}>
          <Slider
            aria-label={`Seek ${filename}`}
            min={0}
            max={duration || 1}
            step={0.1}
            value={[Math.min(position, duration)]}
            disabled={!duration}
            onValueChange={([next]) => {
              if (!audio.current || next === undefined) return;
              audio.current.currentTime = next;
              setPosition(next);
            }}
          />
        </div>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {voiceNote && duration > 0 ? (
          <>
            <span className="@max-[15rem]:hidden">
              <span className="text-foreground">{clock(position)}</span>
              {` / ${clock(Math.ceil(duration))}`}
            </span>
            <span className="text-foreground @min-[15rem]:hidden">
              {clock(position || Math.ceil(duration))}
            </span>
          </>
        ) : (
          `${clock(position)}${duration > 0 ? ` / ${clock(Math.ceil(duration))}` : ""}`
        )}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant={voiceNote ? "accent" : "ghost"}
            hitSlop={voiceNote ? "coarse" : undefined}
            size="xs"
            aria-label={`Playback speed ${speed}×`}
          >
            {speed}×
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            value={String(speed)}
            onValueChange={(value) => {
              const next = speeds.find((speed) => String(speed) === value);
              if (!next || !audio.current) return;
              audio.current.playbackRate = next;
              setSpeed(next);
            }}
          >
            {speeds.map((speed) => (
              <DropdownMenuRadioItem key={speed} value={String(speed)}>
                {speed}×
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
