import { receiveShare } from "./share-target";
import { expect, test } from "bun:test";

test("stages a file without a caption and keeps its name out of the redirect", async () => {
  const form = new FormData();
  form.append("files", new File(["private"], "note.txt", { type: "text/plain" }));
  const id = crypto.randomUUID();
  let content = "";
  const response = await receiveShare(
    new Request("https://substrate.test/share/receive", { method: "POST", body: form }),
    async (_, files) => {
      content = await files![0]!.text();
      return { id };
    },
  );
  expect(content).toBe("private");
  expect(response.headers.get("location")).toBe(`https://substrate.test/share/${id}`);
});

test("stages content before redirecting to an opaque draft URL, without writing to a workspace", async () => {
  const id = crypto.randomUUID();
  let staged = "";
  const response = await receiveShare(
    new Request("https://substrate.test/share/receive", {
      method: "POST",
      body: new URLSearchParams({ text: "A private link" }),
    }),
    async (body) => {
      staged = body;
      return { id };
    },
  );
  expect(staged).toBe("A private link");
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(`https://substrate.test/share/${id}`);
});

test("storage failure opens a safe error page rather than dropping content into the URL", async () => {
  const response = await receiveShare(
    new Request("https://substrate.test/share/receive", {
      method: "POST",
      body: new URLSearchParams({ text: "Secret" }),
    }),
    async () => {
      throw new Error("Quota exceeded");
    },
  );
  expect(response.headers.get("location")).toBe("https://substrate.test/share");
});
