import { pageAfterEntity } from "./pagination";
import { expect, test } from "bun:test";

const ids = (count: number) => Array.from({ length: count }, (_, index) => `id-${index}`);

test("a page of the largest size asks for the next row, since a list returns at most 100", async () => {
  const takes: number[] = [];
  const probes: string[] = [];
  const page = await pageAfterEntity(
    100,
    async (take) => {
      takes.push(take);
      return ids(take);
    },
    async (last) => {
      probes.push(last);
      return false;
    },
    (row) => row,
  );
  expect(takes).toEqual([100]);
  expect(probes).toEqual(["id-99"]);
  expect(page).toEqual({ items: ids(100), next: null });
});
