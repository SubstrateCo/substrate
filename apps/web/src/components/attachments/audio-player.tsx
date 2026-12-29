import { useCallback, useRef, useState, type ReactNode } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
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
import { Pause, Play } from "lucide-react";
import { toast } from "sonner";

const speeds = [1, 1.25, 1.5, 2];
const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export function AudioPlayer({
  src,
  filename,
  autoPlay,
  onError,
}: {
  src: string;
  filename: string;
  autoPlay?: boolean;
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
  return (
    <div
      role="group"
      aria-label={`Audio player ${filename}`}
      className="flex min-w-0 items-center gap-2 py-1"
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
      <IconAction
        type="button"
        variant="accent"
        size="icon"
        label={`${playing ? "Pause" : "Play"} ${filename}`}
        aria-busy={waiting}
        onClick={() => void toggle()}
      >
        {playIcon}
      </IconAction>
      <div className="flex h-8 min-w-0 flex-1 items-center px-1">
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
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {clock(position)}
        {duration > 0 && ` / ${clock(Math.ceil(duration))}`}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="xs" aria-label={`Playback speed ${speed}×`}>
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
