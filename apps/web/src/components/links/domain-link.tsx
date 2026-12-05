import { recognizeUrl, type RecognizedUrl } from "@substrate/contracts/urls";

import { useQuery } from "@tanstack/react-query";

import { Children, useState, type ComponentProps, type ReactNode } from "react";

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
import { getLinkMetadata } from "@/api/links/metadata";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { TextLink } from "@/components/ui/text-link";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { queryKeys } from "@/queries/keys";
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

function LinkIcon({ link }: { link: RecognizedUrl }) {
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

function useLinkTitle(href: string, enabled = true) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery({
    queryKey: queryKeys.linkMetadata(organizationId, href),
    queryFn: ({ signal }) => getLinkMetadata({ data: { organizationId, href }, signal }),
    staleTime: 5 * 60_000,
    retry: false,
    enabled: enabled && /^https?:\/\//i.test(href),
  });
  return query.data?.title;
}

/** Custom labels stay intact; the destination is always available on hover and focus. */
export function DomainLink({ href, children, ...props }: ComponentProps<typeof TextLink>) {
  const link = href ? recognizeUrl(href) : null;
  const parts = Children.toArray(children);
  // oxlint-disable-next-line deslop/no-runtime-typeof -- ReactNode is a presentation union; only plain text labels can be replaced safely.
  const text = parts.filter((child): child is string => typeof child === "string");
  const rawLabel = children == null || (parts.length === text.length && text.join("") === href);
  const title = useLinkTitle(href ?? "", !!link && rawLabel);
  return (
    <TextLink {...props} href={href} title={href}>
      {link && link.provider !== "web" && (
        <span className="mr-1 inline-flex align-text-bottom">
          <LinkIcon link={link} />
        </span>
      )}
      {rawLabel ? (title ?? children ?? link?.title ?? href) : children}
    </TextLink>
  );
}

export function LinkPreview({ link }: { link: RecognizedUrl }) {
  const title = useLinkTitle(link.href);
  return (
    <Item size="xs">
      <ItemMedia variant="icon">
        <LinkIcon link={link} />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="max-w-full">
          <TextLink href={link.href} title={link.href} className="min-w-0 truncate">
            {title ?? link.title}
          </TextLink>
        </ItemTitle>
        <ItemDescription>
          {link.site === link.hostname ? link.hostname : `${link.site} · ${link.hostname}`}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <CopyButton
          size="icon-sm"
          label="Copy link"
          onCopy={() => navigator.clipboard.writeText(link.href)}
        />
      </ItemActions>
    </Item>
  );
}

export function StandaloneLink({ href, children }: { href: string; children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const link = recognizeUrl(href);
  if (!link || link.provider === "web" || hidden) return <p>{children}</p>;
  return (
    <div className="not-typeset">
      <LinkPreview link={link} />
      <Button variant="ghost" size="xs" onClick={() => setHidden(true)}>
        Hide preview
      </Button>
    </div>
  );
}
