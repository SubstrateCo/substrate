import { PostHog } from "posthog-node";

export function createPostHog(apiKey: string) {
  return new PostHog(apiKey, { enableExceptionAutocapture: false });
}
