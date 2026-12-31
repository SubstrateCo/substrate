import { GoogleUnavailable } from "./errors";
import { Effect, Option, Stream } from "effect";

export interface GooglePage {
  nextPageToken?: string;
  nextSyncToken?: string;
}

interface PageState {
  pageToken: string | undefined;
  count: number;
}

const maxPages = 200;

export function googlePages<Page extends GooglePage, Error, Requirements>(
  fetchPage: (pageToken: string | undefined) => Effect.Effect<Page, Error, Requirements>,
): Stream.Stream<Page, Error | GoogleUnavailable, Requirements> {
  const initial: PageState = {
    pageToken: undefined,
    count: 0,
  };
  return Stream.paginate(
    initial,
    Effect.fnUntraced(function* ({ pageToken, count }) {
      if (count >= maxPages)
        return yield* Effect.fail(
          new GoogleUnavailable("provider_paging", "Google returned too many pages."),
        );
      const page = yield* fetchPage(pageToken);
      return [
        [page],
        page.nextPageToken
          ? Option.some({ pageToken: page.nextPageToken, count: count + 1 })
          : Option.none(),
      ] as const;
    }),
  );
}
