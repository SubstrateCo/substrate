import { fileMediaKind } from "@substrate/contracts/files/media";

import { useCallback, useState } from "react";

import { AudioPlayer } from "./audio-player";
import { ContentNotice } from "@/components/feedback/content-notice";
import { cn } from "cn";
import { File } from "lucide-react";

type MediaPlayerProps = {
  src: string;
  filename: string;
  contentType: string;
  autoPlay?: boolean;
  fill?: boolean;
  voiceNote?: boolean;
};

export function MediaPlayer(props: MediaPlayerProps) {
  return <MediaPlayback key={props.src} {...props} />;
}

function MediaPlayback({
  src,
  filename,
  contentType,
  autoPlay,
  fill,
  voiceNote,
}: MediaPlayerProps) {
  const [failed, setFailed] = useState(false);
  const attachPlayer = useCallback(
    (element: HTMLMediaElement | null) => {
      if (!element) return;
      if (!element.hasAttribute("src")) element.src = src;
      return () => {
        element.pause();
        element.removeAttribute("src");
        element.load();
      };
    },
    [src],
  );
  const kind = fileMediaKind(contentType);
  if (failed || !kind)
    return (
      <ContentNotice
        variant="inline"
        icon={File}
        title="This file could not be played. Download it to open in another app."
      />
    );
  const props = {
    ref: attachPlayer,
    src,
    controls: true,
    autoPlay,
    preload: "metadata",
    "aria-label": filename,
    onError: () => setFailed(true),
  } as const;
  return kind === "video" ? (
    <video
      {...props}
      playsInline
      className={cn("w-full", fill ? "h-full min-h-0 object-contain" : "max-h-96 rounded-lg")}
    />
  ) : (
    <AudioPlayer
      src={src}
      filename={filename}
      voiceNote={voiceNote}
      autoPlay={autoPlay}
      onError={() => setFailed(true)}
    />
  );
}
