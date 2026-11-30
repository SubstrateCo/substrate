import type {
  contextEntity,
  contextRelated,
  contextResponsible,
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
export const getResponsibleRecords = ({
  data,
  signal,
}: ApiInput<z.input<typeof contextResponsible>>) =>
  readResult(
    api.context.responsible.$get(
      { query: { ...data, limit: data.limit?.toString() } },
      { init: { signal } },
    ),
  ).then((result) => result.result);
export const getRelatedContext = ({ data, signal }: ApiInput<z.input<typeof contextRelated>>) =>
  readResult(
    api.context.related.$get(
      { query: { ...data, limit: data.limit?.toString() } },
      { init: { signal } },
    ),
  );
export type RelatedMessage = NonNullable<
  Awaited<ReturnType<typeof getRelatedContext>>["messages"]
>["items"][number];
export const getMessageTargets = ({ data, signal }: ApiInput<z.input<typeof contextTargets>>) =>
  readResult(api.context["message-targets"].$post({ json: data }, { init: { signal } }));
export type MessageTarget = Awaited<ReturnType<typeof getMessageTargets>>[number];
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
export const attachWork = ({ data, signal }: ApiInput<z.input<typeof contextLink>>) =>
  readResult(api.context.links.$post({ json: data }, { init: { signal } }));
export const changeRecordLink = ({ data, signal }: ApiInput<RecordLinkInput>, remove: boolean) =>
  readResult(
    api.context["record-links"][remove ? "$delete" : "$post"]({ json: data }, { init: { signal } }),
  );
