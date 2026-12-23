import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthLink } from "@/components/auth/auth-link";
import { DesktopInstall } from "@/components/onboarding/desktop-install";
import { useClientEnvironment } from "@/hooks/browser/use-client-environment";
import { useAuthLink } from "@/hooks/navigation/use-auth-href";

export function DownloadScreen({ destination }: { destination: string }) {
  const authLink = useAuthLink();
  const { mobilePlatform } = useClientEnvironment();
  return (
    <AuthFrame
      title={mobilePlatform ? "Open Substrate" : "Substrate for desktop"}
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
