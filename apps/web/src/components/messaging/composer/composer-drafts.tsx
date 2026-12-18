import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  ComposerDraftFocus,
  ComposerDraftReferences,
  ComposerDraftRestoration,
  ComposerDrafts,
  ComposerDraftSession,
  ComposerSendRequests,
} from "./composer-draft-context";
import { createSavedDraftSession } from "./saved-draft-session";
import { isAccessFailure } from "@/api/access-failure";
import { listConversations } from "@/api/messaging/requests";
import { registerDraftSource } from "@/lib/navigation/unsaved-drafts";
import { registerSavedDraftReset } from "@/lib/saved-drafts";
import { subscribeDraftAccess } from "@/queries/messaging/draft-access";

const authenticatedRoute = getRouteApi("/_authenticated");

export function ComposerDraftProvider({
  organizationId,
  children,
}: {
  organizationId: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const { session } = authenticatedRoute.useRouteContext();
  const restoration = useRef(Promise.resolve());
  const mounted = useRef(true);
  const [{ saved, value }] = useState(() => {
    const scope =
      organizationId &&
      session.user.emailVerified &&
      session.session.activeOrganizationId === organizationId
        ? { userId: session.user.id, organizationId }
        : null;
    const saved = createSavedDraftSession(scope);
    return {
      saved,
      value: {
        drafts: saved.drafts,
        references: saved.references,
        focus: new Map<string, number>(),
        requests: saved.requests,
        restore: () => restoration.current,
        persist: (key: string) => saved.prepareSend(key, () => mounted.current),
      },
    };
  });

  useEffect(() => registerDraftSource(saved), [saved]);
  useEffect(() => {
    mounted.current = true;
    const stop = registerSavedDraftReset(saved.reset);
    return () => {
      mounted.current = false;
      stop();
    };
  }, [saved]);

  useEffect(() => {
    if (!organizationId) return;
    const controller = new AbortController();
    // Do not hydrate from cached membership or conversation lists. Each restored
    // conversation must be checked against the current authenticated server session.
    function recover(org: string) {
      const checks = new Map<string, Promise<boolean>>();
      const attempt = saved.restore((key) => {
        if (!key.startsWith(`${org}:`)) return Promise.resolve(false);
        const conversationId = key.split(":")[1]!;
        let check = checks.get(conversationId);
        if (!check) {
          check = listConversations({
            data: { organizationId: org, conversationId },
            signal: controller.signal,
          })
            .then((rows) => rows.some((row) => row.id === conversationId))
            .catch((error) => {
              if (isAccessFailure(error)) return false;
              throw error;
            });
          checks.set(conversationId, check);
        }
        return check;
      }, controller.signal);
      restoration.current = attempt;
      void attempt.catch(() => {
        if (!controller.signal.aborted)
          window.addEventListener("online", () => recover(org), {
            once: true,
            signal: controller.signal,
          });
      });
    }
    recover(organizationId);
    return () => controller.abort();
  }, [organizationId, saved]);

  useEffect(() => {
    if (!organizationId) return;
    return subscribeDraftAccess(client, organizationId, saved.keep);
  }, [client, organizationId, saved]);

  return (
    <ComposerDraftSession value={value}>
      <ComposerDrafts value={value.drafts}>
        <ComposerDraftReferences value={value.references}>
          <ComposerDraftFocus value={value.focus}>
            <ComposerDraftRestoration value={value.restore}>
              <ComposerSendRequests value={value.requests}>{children}</ComposerSendRequests>
            </ComposerDraftRestoration>
          </ComposerDraftFocus>
        </ComposerDraftReferences>
      </ComposerDrafts>
    </ComposerDraftSession>
  );
}
