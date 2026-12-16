import { interfaceCatalog } from "@substrate/contracts/interfaces/catalog";
import { hostAllowed } from "@substrate/contracts/interfaces/runtime";

import { useQuery } from "@tanstack/react-query";

import { useContext, useEffect, useState } from "react";

import { InterfaceNetworkContext } from "../network-context";
import type { CatalogProps } from "./components";
import { fileImageUrl } from "@/api/files/library";
import { ContentNotice } from "@/components/feedback/content-notice";
import { Image } from "@/components/ui/image";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { interfaceImageOptions } from "@/queries/interfaces/image";
import { cn } from "cn";

const heights = { sm: "h-40", md: "h-60", lg: "h-80" } as const;

export function ImageView({ element }: CatalogProps<"Image">) {
  const { organizationId } = useWorkspaceScope();
  const hosts = useContext(InterfaceNetworkContext);
  // Bindings bypass literal catalog validation. Check them before creating any image URL.
  const parsed = interfaceCatalog.Image.props.safeParse(element.props);
  const props = parsed.success ? parsed.data : undefined;
  const fallback = <ContentNotice variant="inline" title="Image unavailable" />;
  let content = fallback;
  if (props && "fileRecordId" in props.source) {
    content = (
      <Image
        src={fileImageUrl(organizationId, props.source.fileRecordId)}
        alt={props.alt}
        className={cn("size-full", props.fit === "cover" ? "object-cover" : "object-contain")}
        fallback={fallback}
      />
    );
  } else if (
    props &&
    "url" in props.source &&
    hostAllowed(hosts, new URL(props.source.url).hostname)
  ) {
    content = (
      <ExternalImage
        key={`${organizationId}:${props.source.url}`}
        organizationId={organizationId}
        url={props.source.url}
        hosts={hosts}
        alt={props.alt}
        fit={props.fit}
      />
    );
  }
  return (
    <div
      className={cn(
        "flex w-full min-w-0 items-center justify-center overflow-hidden rounded-lg bg-muted",
        heights[props?.size ?? "md"],
      )}
    >
      {content}
    </div>
  );
}

function ExternalImage({
  organizationId,
  url,
  hosts,
  alt,
  fit,
}: {
  organizationId: string;
  url: string;
  hosts: readonly string[];
  alt: string;
  fit?: "contain" | "cover";
}) {
  const image = useQuery(interfaceImageOptions(organizationId, url, hosts));
  if (image.isPending) return <ContentNotice variant="inline" title="Loading image" />;
  if (!image.data) return <ContentNotice variant="inline" title="Image unavailable" />;
  return <BlobImage blob={image.data} alt={alt} fit={fit} />;
}

function BlobImage({ blob, alt, fit }: { blob: Blob; alt: string; fit?: "contain" | "cover" }) {
  const [resource, setResource] = useState<{ blob: Blob; src: string }>();
  useEffect(() => {
    const src = URL.createObjectURL(blob);
    // oxlint-disable-next-line react/set-state-in-effect -- Create the browser resource after commit and release it on replacement or unmount.
    setResource({ blob, src });
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  if (resource?.blob !== blob) return <ContentNotice variant="inline" title="Loading image" />;
  return (
    <Image
      src={resource.src}
      alt={alt}
      className={cn("size-full", fit === "cover" ? "object-cover" : "object-contain")}
      fallback={<ContentNotice variant="inline" title="Image unavailable" />}
    />
  );
}
