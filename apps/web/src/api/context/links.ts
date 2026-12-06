import type {
  contextEntity,
  contextFollow,
  contextMessage,
  contextRelated,
  contextMessagePage,
  contextTargets,
  contextLink,
  contextRecordLabels,
  RecordLabel,
} from "@substrate/contracts/context/input";
import type { RecordLinkInput } from "@substrate/contracts/context/record-links";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api } from "../client";
import type { z } from "zod";

export const getMessagePage = ({ data, signal }: ApiInput<z.input<typeof contextMessagePage>>) =>
  readResult(api.context["message-page"].$post({ json: data }, { init: { signal } }));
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
export const getMessageLocation = ({ data, signal }: ApiInput<z.input<typeof contextMessage>>) =>
  readResult(api.context["message-location"].$get({ query: data }, { init: { signal } }));
export const getRecordLabels = ({
  data,
  signal,
}: ApiInput<z.input<typeof contextRecordLabels>>): Promise<RecordLabel[]> =>
  readResult(api.context["record-labels"].$post({ json: data }, { init: { signal } })).then(
    (result) => result.items,
  );
/** The record's own discussion, or null while nobody has opened it. */
export const getRecordDiscussion = ({ data, signal }: ApiInput<z.input<typeof contextEntity>>) =>
  readResult(api.context.discussion.$get({ query: data }, { init: { signal } }));
/** Opens the record's own discussion, creating it on first use. */
export const openRecordDiscussion = ({ data, signal }: ApiInput<z.input<typeof contextEntity>>) =>
  readResult(api.context.discussion.$post({ json: data }, { init: { signal } }));
/** Whether the person follows the record's discussion, and whether by their own choice. */
export const getRecordFollowing = ({ data, signal }: ApiInput<z.input<typeof contextEntity>>) =>
  readResult(api.context.following.$get({ query: data }, { init: { signal } }));
/** Follows or unfollows the record's discussion, opening it on first use. */
export const followRecord = ({ data, signal }: ApiInput<z.input<typeof contextFollow>>) =>
  readResult(api.context.follow.$post({ json: data }, { init: { signal } }));
export const attachWork = ({ data, signal }: ApiInput<z.input<typeof contextLink>>) =>
  readResult(api.context.links.$post({ json: data }, { init: { signal } }));
export const changeRecordLink = ({ data, signal }: ApiInput<RecordLinkInput>, remove: boolean) =>
  readResult(
    api.context["record-links"][remove ? "$delete" : "$post"]({ json: data }, { init: { signal } }),
  );
