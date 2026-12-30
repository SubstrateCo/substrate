import { recognizeUrl, type LinkMetadata, type RecognizedUrl } from "@substrate/contracts/urls";

import { useQuery } from "@tanstack/react-query";

import { Children, useState, type ComponentProps } from "react";

import { groupLinks } from "./group-links";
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
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { RowActions } from "@/components/layout/actions/row-actions";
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
import { linkTitleOptions } from "@/queries/links/titles";
import { FileText, Globe, Link2, Play, ShoppingBag, Video } from "lucide-react";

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
  else if (link.kind === "video") Icon = Play;
  else if (link.kind === "meeting") Icon = Video;
  else if (link.kind === "issue") Icon = Link2;
  else if (link.provider === "amazon") Icon = ShoppingBag;
  const fallback = <Icon aria-hidden="true" className="size-4 shrink-0" />;
  let brand: { src: string; darkSrc?: string } | undefined;
  if (link.provider === "google") brand = googleProducts.get(link.site);
  else if (link.provider !== "web" && link.provider !== "amazon") brand = brands[link.provider];
  return brand ? (
    <span className="inline-flex size-4 shrink-0">
      <Image {...brand} alt="" aria-hidden="true" layout="fill" fit="contain" fallback={fallback} />
    </span>
  ) : (
    fallback
  );
}

function useLinkMetadata(href: string, enabled = true) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery({
    ...linkTitleOptions(organizationId, href),
    enabled: enabled && /^https?:\/\//i.test(href),
  });
  return query.data ?? undefined;
}

/** Custom labels stay intact; the destination is always available on hover and focus. */
export function DomainLink({ href, children, ...props }: ComponentProps<typeof TextLink>) {
  const link = href ? recognizeUrl(href) : null;
  const parts = Children.toArray(children);
  // oxlint-disable-next-line deslop/no-runtime-typeof -- ReactNode is a presentation union; only plain text labels can be replaced safely.
  const plain = parts.every((child) => typeof child === "string");
  const rawLabel = children == null || (plain && parts.join("") === href);
  const metadata = useLinkMetadata(href ?? "", !!link && rawLabel);
  return (
    <TextLink {...props} href={href} title={href}>
      {link && link.provider !== "web" && (
        <span className="mr-1 inline-flex align-text-bottom">
          <LinkIcon link={link} />
        </span>
      )}
      {rawLabel ? (metadata?.title ?? children ?? link?.title ?? href) : children}
    </TextLink>
  );
}

function LinkSource({ link, metadata }: { link: RecognizedUrl; metadata?: LinkMetadata }) {
  const source = metadata?.author || metadata?.siteName || link.site;
  const authorUrl = metadata?.authorUrl;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <LinkIcon link={link} />
      {authorUrl ? (
        <TextLink variant="quiet" href={authorUrl} overflow="truncate">
          <span className="font-medium text-foreground">{source}</span>
        </TextLink>
      ) : (
        <span className="truncate">{source}</span>
      )}
      {link.provider === "x" && authorUrl && (
        <span className="truncate">@{new URL(authorUrl).pathname.slice(1)}</span>
      )}
      {link.provider === "web" && source !== link.hostname && (
        <span className="truncate">{link.hostname.replace(/^www\./, "")}</span>
      )}
    </div>
  );
}

export function LinkPreview({ link, framed = false }: { link: RecognizedUrl; framed?: boolean }) {
  const metadata = useLinkMetadata(link.href);
  const description = metadata?.description;
  const post = link.provider === "x" && description;
  const title = post || (metadata?.title ?? link.title);
  return (
    <div className="group/row">
      <Item variant={framed ? "outline" : "default"} wrap="never" alignment="start">
        <ItemContent>
          <div className="flex min-h-16 min-w-0 flex-col justify-center gap-1">
            <LinkSource link={link} metadata={metadata} />
            <div className="flex min-w-0">
              <ItemTitle>
                <TextLink href={link.href} title={link.href} variant="quiet" overflow="wrap">
                  <span className="line-clamp-2">{title}</span>
                </TextLink>
              </ItemTitle>
            </div>
            {description && description !== title && (
              <ItemDescription>{description}</ItemDescription>
            )}
          </div>
        </ItemContent>
        {metadata?.image && (
          <ItemMedia>
            <div className="h-16 w-24 overflow-hidden rounded-md">
              <Image
                src={metadata.image}
                alt=""
                referrerPolicy="no-referrer"
                layout="fill"
                fit="cover"
                fallback={
                  <div className="flex h-16 w-24 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <LinkIcon link={link} />
                  </div>
                }
              />
            </div>
          </ItemMedia>
        )}
        <ItemActions>
          <RowActions label="Link actions">
            <CopyButton
              size="icon-sm"
              label="Copy link"
              onCopy={() => navigator.clipboard.writeText(link.href)}
            />
          </RowActions>
        </ItemActions>
      </Item>
    </div>
  );
}

export function LinkPreviewGroup({ hrefs }: { hrefs: string[] }) {
  const [hidden, setHidden] = useState(false);
  const links = groupLinks(hrefs);
  if (hidden)
    return (
      <div className="flex flex-col gap-1">
        {links.map((link) => (
          <DomainLink key={link.href} href={link.href}>
            {link.href}
          </DomainLink>
        ))}
      </div>
    );
  return (
    <div className={`not-typeset @container my-2 w-full ${links.length === 1 ? "max-w-xl" : ""}`}>
      <div className={links.length === 1 ? "grid gap-2" : "grid gap-2 @2xl:grid-cols-2"}>
        {links.map((link) => (
          <LinkPreview key={link.href} link={link} framed />
        ))}
      </div>
      <Button variant="ghost" size="xs" onClick={() => setHidden(true)}>
        <span className="text-muted-foreground">
          {links.length === 1 ? "Hide preview" : "Hide previews"}
        </span>
      </Button>
    </div>
  );
}
