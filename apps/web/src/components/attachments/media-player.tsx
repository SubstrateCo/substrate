import { fileMediaKind } from "@substrate/contracts/files/media";

import { useCallback, useState } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { File } from "lucide-react";

type MediaPlayerProps = { src: string; filename: string; contentType: string; autoPlay?: boolean };

export function MediaPlayer(props: MediaPlayerProps) {
  return <MediaPlayback key={props.src} {...props} />;
}

function MediaPlayback({ src, filename, contentType, autoPlay }: MediaPlayerProps) {
  const [failed, setFailed] = useState(false);
  const attachPlayer = useCallback((element: HTMLMediaElement | null) => {
    if (!element) return;
    return () => {
      element.pause();
      element.removeAttribute("src");
      element.load();
    };
  }, []);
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
    <video {...props} playsInline className="max-h-96 w-full rounded-lg" />
  ) : (
    <audio {...props} className="w-full" />
  );
}
