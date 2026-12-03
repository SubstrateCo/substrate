import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { shouldLoadModelCatalog } from "./model-picker";
import { expect, test } from "bun:test";

test("the closed model picker loads only its selected catalog; opening loads installed alternatives", async () => {
  const client = new QueryClient();
  const reads = [0, 0, 0];
  const options = (index: number, open: boolean) => {
    const read = async () => {
      reads[index]++;
      return [];
    };
    return {
      queryKey: ["models", index],
      staleTime: Infinity,
      enabled: shouldLoadModelCatalog({
        selected: index === 0,
        open,
        installed: true,
        inView: index === 0,
      }),
      queryFn: () => read(),
    };
  };
  const observers = reads.map((_, index) => new QueryObserver(client, options(index, false)));
  const stops = observers.map((observer) => observer.subscribe(() => {}));
  try {
    await Promise.all(
      client
        .getQueryCache()
        .getAll()
        .map((query) => Promise.resolve(query.promise)),
    );
    expect(reads).toEqual([1, 0, 0]);
    observers.forEach((observer, index) => observer.setOptions(options(index, true)));
    await Promise.all(
      client
        .getQueryCache()
        .getAll()
        .map((query) => Promise.resolve(query.promise)),
    );
    expect(reads).toEqual([1, 1, 1]);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});
