import { authClient } from "@/api/auth-client";
import { GuestRoute, VerifyEmailScreen } from "@/components/auth";

/** Verify an email. A signed-in person who is not verified yet sees their own address. */
export default function VerifyEmailRoute() {
  const session = authClient.useSession();
  return (
    <GuestRoute>
      <VerifyEmailScreen email={session.data?.user.email} />
    </GuestRoute>
  );
}
