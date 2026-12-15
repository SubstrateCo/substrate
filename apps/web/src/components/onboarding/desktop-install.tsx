import {
  desktopLink,
  desktopPath,
  type InstallerPlatform,
} from "@substrate/contracts/desktop/links";

import { useQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { ErrorState } from "@/components/feedback/states/error-state";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useMediaQuery } from "@/hooks/use-media-query";
import { safeRedirect } from "@/lib/auth/navigation";
import {
  browserInstallerArchitecture,
  browserInstallerPlatform,
  chooseInstallers,
  type InstallMode,
  installerPlatformNames,
  installMode,
  isMacBrowser,
} from "@/lib/browser/installer";
import { isMobileBrowser } from "@/lib/browser/platform";
import { desktop } from "@/lib/desktop/identity";
import { resourceState } from "@/lib/resource-state";
import { desktopReleaseQueryOptions } from "@/queries/desktop/release";
import { ArrowUpRight, Download, Laptop } from "lucide-react";

const downloadHref = (platform: InstallerPlatform) => `/desktop/download?platform=${platform}`;

export function DesktopInstall({
  destination,
  browserLink,
  heading = true,
}: {
  destination: string;
  browserLink: LinkProps;
  heading?: boolean;
}) {
  const mobile = isMobileBrowser(navigator);
  const release = useQuery({
    ...desktopReleaseQueryOptions(),
    enabled: !mobile,
    retryOnMount: false,
  });
  const path = desktopPath.safeParse(safeRedirect(destination));
  const [architecture, setArchitecture] = useState<"x64" | "arm64">();
  useEffect(() => {
    void browserInstallerArchitecture(navigator).then(setArchitecture);
  }, []);
  const platform = browserInstallerPlatform(navigator, architecture);
  const installers = chooseInstallers(
    {
      windows: release.data?.windowsAvailable ?? false,
      mac: release.data?.macAvailable ?? false,
      "mac-x64": release.data?.macX64Available ?? false,
    },
    platform,
  );
  const mode: InstallMode = mobile
    ? { kind: "browser" }
    : installMode(
        resourceState(release).status,
        installers.primary,
        isMacBrowser(navigator) &&
          !platform &&
          installers.others.some((other) => other === "mac" || other === "mac-x64"),
      );
  const others = mobile ? [] : installers.others;
  const onRetry = () => void release.refetch();
  const loading = mode.kind === "loading";
  const phone = useMediaQuery("(max-width: 767px)") || mobile;
  const { title, description } = phone
    ? {
        title: "Continue in your browser",
        description:
          "Use Substrate on this device. The desktop app is also available for your computer.",
      }
    : installCopy(platform, mode);

  const summary = <p className="text-sm text-muted-foreground">{description}</p>;

  return (
    <section
      className="space-y-4"
      aria-labelledby={heading ? "desktop-install-title" : undefined}
      aria-label={heading ? undefined : title}
      aria-busy={loading}
    >
      {heading ? (
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
          >
            <Laptop className="size-4" />
          </span>
          <div className="min-w-0 space-y-1">
            {/* oxlint-disable-next-line shadcn/no-restyle -- Balance mobile line breaks without changing the heading's type role. */}
            <Heading level={2} id="desktop-install-title" className="max-sm:text-balance">
              {title}
            </Heading>
            {summary}
          </div>
        </div>
      ) : (
        summary
      )}
      <InstallError mode={mode} onRetry={onRetry} />
      <div className="flex flex-col gap-2">
        {phone && (
          <Button asChild size="lg">
            <Link {...browserLink}>Continue in browser</Link>
          </Button>
        )}
        {(!phone || mode.kind === "download") && (
          <InstallPrimaryAction mode={mode} browserLink={browserLink} secondary={phone} />
        )}
        {!mobile && (
          <Button asChild size="lg" variant="outline">
            <a
              href={desktopLink(path.success ? path.data : "/messages", desktop.scheme)}
              rel="noreferrer"
            >
              <ArrowUpRight aria-hidden="true" />
              Open Substrate
            </a>
          </Button>
        )}
        <InstallSecondaryLinks
          mode={mode}
          others={others}
          browserLink={browserLink}
          hideBrowser={phone}
        />
      </div>
    </section>
  );
}

function installCopy(platform: InstallerPlatform | undefined, mode: InstallMode) {
  const title = "Get the desktop app";
  if (mode.kind === "choose")
    return {
      title: "Choose your Mac download",
      description:
        "In Apple menu → About This Mac, check Chip (Apple Silicon) or Processor (Intel), then choose below.",
    };
  if (mode.kind === "download")
    return {
      title,
      description: `Install Substrate for ${installerPlatformNames[mode.platform]}, then sign in with the same account.`,
    };
  if (mode.kind === "browser")
    return {
      title: `The ${platform ? installerPlatformNames[platform] : "desktop"} app is coming soon`,
      description: "Keep working in your browser for now. If you already have the app, open it.",
    };
  return { title, description: "Install Substrate, then sign in with the same account." };
}

function InstallError({ mode, onRetry }: { mode: InstallMode; onRetry: () => void }) {
  if (mode.kind !== "error") return null;
  return (
    <ErrorState
      variant="compact"
      title="Couldn’t check for the installer"
      description="You can still open an installed app or continue in your browser."
      onRetry={onRetry}
    />
  );
}

function InstallPrimaryAction({
  mode,
  browserLink,
  secondary = false,
}: {
  mode: InstallMode;
  browserLink: LinkProps;
  secondary?: boolean;
}) {
  if (mode.kind === "download")
    return (
      <Button asChild size="lg" variant={secondary ? "outline" : "default"}>
        <a href={downloadHref(mode.platform)} rel="noreferrer">
          <Download aria-hidden="true" />
          Download for {installerPlatformNames[mode.platform]}
        </a>
      </Button>
    );
  if (mode.kind === "browser")
    return (
      <Button asChild size="lg">
        <Link {...browserLink}>Continue in browser</Link>
      </Button>
    );
  return null;
}

function InstallSecondaryLinks({
  mode,
  others,
  browserLink,
  hideBrowser,
}: {
  mode: InstallMode;
  others: InstallerPlatform[];
  browserLink: LinkProps;
  hideBrowser: boolean;
}) {
  const browser = mode.kind === "download" || mode.kind === "error" || mode.kind === "choose";
  return (
    <div className="flex flex-wrap justify-center gap-x-4">
      {others.map((other) => (
        <Button
          key={other}
          asChild
          size={mode.kind === "choose" && other !== "windows" ? "lg" : "sm"}
          variant={mode.kind === "choose" && other !== "windows" ? "outline" : "link"}
        >
          <a href={downloadHref(other)} rel="noreferrer">
            Download for {installerPlatformNames[other]}
          </a>
        </Button>
      ))}
      {browser && !hideBrowser && (
        <Button asChild size="sm" variant="link">
          <Link {...browserLink}>Continue in browser</Link>
        </Button>
      )}
    </div>
  );
}
