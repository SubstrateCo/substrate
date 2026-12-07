import { authDestination } from "@/features/auth/navigation";
import { mobileRouteFromUrl } from "@/lib/record-links";

/**
 * Web and `substrate-mobile:` links map to their mobile route. A mobile route itself, such as a
 * notification's, opens when it passes the same checks as a sign-in continuation.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  return mobileRouteFromUrl(path, process.env.EXPO_PUBLIC_WEB_URL) ?? authDestination(path) ?? "/";
}
