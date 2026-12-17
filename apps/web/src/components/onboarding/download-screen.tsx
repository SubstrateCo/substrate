import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthLink } from "@/components/auth/auth-link";
import { DesktopInstall } from "@/components/onboarding/desktop-install";
import { useAuthLink } from "@/hooks/use-auth-href";
import { useMinWidth } from "@/hooks/use-min-width";

export function DownloadScreen({ destination }: { destination: string }) {
  const authLink = useAuthLink();
  const phone = !useMinWidth("md");
  return (
    <AuthFrame
      title={phone ? "Open Substrate" : "Substrate for desktop"}
      footer={
        <>
          New to Substrate?{" "}
          <AuthLink {...authLink("/signup", destination)}>Create account</AuthLink>
        </>
      }
    >
      <DesktopInstall
        destination={destination}
        browserLink={authLink("/login", destination)}
        heading={false}
      />
    </AuthFrame>
  );
}
