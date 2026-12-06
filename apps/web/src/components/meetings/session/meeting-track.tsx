import { useCallback, useEffect, useRef, useState } from "react";

import { FloatingNotice } from "@/components/feedback/floating-notice";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

export function MeetingVideo({
  track,
  local = false,
  contain = false,
  mirrored = false,
}: {
  track: MediaStreamTrack;
  local?: boolean;
  contain?: boolean;
  /** Flips only this element, as a mirror. The transmitted track is unchanged. */
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = new MediaStream([track]);
    void video.play().catch(() => {});
    return () => {
      video.srcObject = null;
    };
  }, [track]);
  // oxlint-disable-next-line jsx-a11y/media-has-caption -- Live meeting video has no caption track.
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-label={local ? "Your camera preview" : "Participant video"}
      className={cn(
        "h-full w-full",
        contain ? "object-contain" : "object-cover",
        mirrored && "-scale-x-100",
      )}
    />
  );
}

function MeetingAudioTrack({
  track,
  speakerId,
  register,
  onBlocked,
  onOutputError,
}: {
  track: MediaStreamTrack;
  speakerId: string;
  register: (audio: HTMLAudioElement) => () => void;
  onBlocked: (audio: HTMLAudioElement, blocked: boolean) => void;
  onOutputError: (audio: HTMLAudioElement, failed: boolean) => void;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (audio) return register(audio);
  }, [register]);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    // An object, not a reassigned variable, so the React Compiler can memoise this track.
    const run = { active: true };
    audio.srcObject = new MediaStream([track]);
    void audio.play().then(
      () => {
        if (run.active) onBlocked(audio, false);
      },
      () => {
        if (run.active) onBlocked(audio, true);
      },
    );
    return () => {
      run.active = false;
      audio.srcObject = null;
      onBlocked(audio, false);
    };
  }, [onBlocked, track]);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    // An object, not a reassigned variable, so the React Compiler can memoise this track.
    const run = { active: true };
    const route = async () => {
      // oxlint-disable-next-line deslop/no-runtime-typeof -- Speaker routing is an optional browser capability.
      if (typeof audio.setSinkId !== "function") {
        if (speakerId)
          throw new Error("Speaker selection is unavailable here. Use your system sound settings.");
        return;
      }
      try {
        await audio.setSinkId(speakerId);
      } catch {
        await audio.setSinkId("").catch(() => {});
        throw new Error(
          "Your selected speaker is unavailable or access was denied. Using the system default.",
        );
      }
    };
    void route().then(
      () => {
        if (run.active) onOutputError(audio, false);
      },
      () => {
        if (run.active) onOutputError(audio, true);
      },
    );
    return () => {
      run.active = false;
      onOutputError(audio, false);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Reapply speaker routing when this element receives a replacement track.
  }, [onOutputError, speakerId, track]);
  // oxlint-disable-next-line jsx-a11y/media-has-caption -- Live meeting audio has no caption track.
  return <audio ref={ref} autoPlay />;
}

/** Returns the set with or without the item, or the same set when nothing changes. */
function withMember<T>(set: Set<T>, item: T, member: boolean) {
  if (set.has(item) === member) return set;
  const next = new Set(set);
  if (member) next.add(item);
  else next.delete(item);
  return next;
}

export function MeetingAudio({
  tracks,
  speakerId = "",
}: {
  tracks: MediaStreamTrack[];
  speakerId?: string;
}) {
  const elements = useRef(new Set<HTMLAudioElement>());
  const [blocked, setBlocked] = useState(new Set<HTMLAudioElement>());
  const [outputErrors, setOutputErrors] = useState(new Set<HTMLAudioElement>());
  const register = useCallback((audio: HTMLAudioElement) => {
    elements.current.add(audio);
    return () => {
      elements.current.delete(audio);
    };
  }, []);
  const onBlocked = useCallback((audio: HTMLAudioElement, failed: boolean) => {
    setBlocked((previous) => withMember(previous, audio, failed));
  }, []);
  const onOutputError = useCallback((audio: HTMLAudioElement, failed: boolean) => {
    setOutputErrors((previous) => withMember(previous, audio, failed));
  }, []);
  return (
    <>
      {tracks.map((track) => (
        <MeetingAudioTrack
          key={track.id}
          track={track}
          speakerId={speakerId}
          register={register}
          onBlocked={onBlocked}
          onOutputError={onOutputError}
        />
      ))}
      {(blocked.size > 0 || outputErrors.size > 0) && (
        <FloatingNotice className="divide-y">
          {blocked.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <p className="text-xs text-muted-foreground">
                Meeting audio is paused until you allow it.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  for (const audio of elements.current)
                    void audio.play().then(
                      () => {
                        if (elements.current.has(audio)) onBlocked(audio, false);
                      },
                      () => {
                        if (elements.current.has(audio)) onBlocked(audio, true);
                      },
                    );
                }}
              >
                Enable meeting audio
              </Button>
            </div>
          )}
          {outputErrors.size > 0 && (
            <p role="status" className="px-4 py-2 text-xs text-muted-foreground">
              Your selected speaker could not be used. Check Device settings or your system sound
              settings.
            </p>
          )}
        </FloatingNotice>
      )}
    </>
  );
}
