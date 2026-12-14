import type {
  contextRelated,
  contextTargets,
  contextRecordLabels,
  RecordLabel,
  RecordLinkInput,
} from "@substrate/contracts/context/input";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

export const getMessagePage = jsonRequest(api.context["message-page"].$post);
export type MessagePageContext = Awaited<ReturnType<typeof getMessagePage>>[number];
export const getRelatedContext = ({ data, signal }: ApiInput<z.input<typeof contextRelated>>) =>
  readResult(
    api.context.related.$get(
      { query: { ...data, limit: data.limit?.toString() } },
      { init: { signal } },
    ),
  );
/** The server leaves out the root of a message that is its own root; it is the message itself. */
export const getMessageTargets = async ({
  data,
  signal,
}: ApiInput<z.input<typeof contextTargets>>) =>
  (
    await readResult(api.context["message-targets"].$post({ json: data }, { init: { signal } }))
  ).map((target) => ({
    message: target.message,
    root: "root" in target ? target.root : target.message,
  }));
export type MessageTarget = Awaited<ReturnType<typeof getMessageTargets>>[number];
/** Where a message is now, after its thread moved to another channel. */
export const getMessageLocation = get(api.context["message-location"].$get);
export const getRecordLabels = ({
  data,
  signal,
}: ApiInput<z.input<typeof contextRecordLabels>>): Promise<RecordLabel[]> =>
  readResult(api.context["record-labels"].$post({ json: data }, { init: { signal } })).then(
    (result) => result.items,
  );
/** The record's own discussion, or null while nobody has opened it. */
export const getRecordDiscussion = get(api.context.discussion.$get);
/** Opens the record's own discussion, creating it on first use. */
export const openRecordDiscussion = jsonRequest(api.context.discussion.$post);
/** Whether the person follows the record's discussion, and whether by their own choice. */
export const getRecordFollowing = get(api.context.following.$get);
/** Follows or unfollows the record's discussion, opening it on first use. */
export const followRecord = jsonRequest(api.context.follow.$post);
export const attachWork = jsonRequest(api.context.links.$post);
export const changeRecordLink = ({ data, signal }: ApiInput<RecordLinkInput>, remove: boolean) =>
  readResult(
    api.context["record-links"][remove ? "$delete" : "$post"]({ json: data }, { init: { signal } }),
  );
