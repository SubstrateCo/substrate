import type { RecognizedUrl } from "@substrate/contracts/urls";

import githubDark from "./icons/github-dark.svg";
import githubLight from "./icons/github-light.svg";
import googleDocs from "./icons/google-docs.svg";
import googleDrive from "./icons/google-drive.svg";
import googleMeet from "./icons/google-meet.svg";
import googleSheets from "./icons/google-sheets.svg";
import googleSlides from "./icons/google-slides.svg";
import microsoftTeams from "./icons/microsoft-teams.svg";
import reddit from "./icons/reddit.svg";
import xDark from "./icons/x-dark.svg";
import xLight from "./icons/x-light.svg";
import youtube from "./icons/youtube.svg";
import zoom from "./icons/zoom.svg";
import { Image } from "@/components/ui/image";
import { FileText, Globe, Link2, PenTool, Play, Video } from "lucide-react";

const brands = {
  github: { src: githubLight, darkSrc: githubDark },
  youtube: { src: youtube },
  x: { src: xLight, darkSrc: xDark },
  reddit: { src: reddit },
  meet: { src: googleMeet },
  zoom: { src: zoom },
  teams: { src: microsoftTeams },
} satisfies Partial<Record<RecognizedUrl["provider"], { src: string; darkSrc?: string }>>;

const googleProducts = new Map([
  ["Google Docs", { src: googleDocs }],
  ["Google Sheets", { src: googleSheets }],
  ["Google Slides", { src: googleSlides }],
  ["Google Drive", { src: googleDrive }],
]);

export function LinkIcon({ link }: { link: RecognizedUrl }) {
  let Icon = Globe;
  if (link.kind === "document") Icon = FileText;
  else if (link.kind === "design") Icon = PenTool;
  else if (link.kind === "video") Icon = Play;
  else if (link.kind === "meeting") Icon = Video;
  else if (link.kind === "issue") Icon = Link2;
  const fallback = <Icon aria-hidden="true" className="size-4 shrink-0" />;
  let brand: { src: string; darkSrc?: string } | undefined;
  if (link.provider === "google") brand = googleProducts.get(link.site);
  else if (link.provider !== "web") brand = brands[link.provider];
  return brand ? (
    <Image
      {...brand}
      alt=""
      aria-hidden="true"
      className="size-4 shrink-0 object-contain"
      fallback={fallback}
    />
  ) : (
    fallback
  );
}
