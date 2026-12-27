import { withTemporarySecrets } from "../docker/secrets.ts";
import { expect, test } from "bun:test";
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";

for (const fail of [false, true]) {
  test(`temporary synthetic credentials are removed on ${fail ? "exceptional" : "normal"} exit`, async () => {
    let directory = "";
    const running = withTemporarySecrets(async (path) => {
      directory = path;
      await writeFile(join(path, "credentials.json"), '{"token":"synthetic"}');
      await access(join(path, "credentials.json"));
      if (fail) throw new Error("synthetic spawn failure");
      return 17;
    });
    if (fail) {
      const error = await running.catch((failure) => failure);
      expect(error).toBeInstanceOf(Error);
      expect(error.message).toBe("synthetic spawn failure");
    } else expect(await running).toBe(17);
    const exists = await access(directory).then(
      () => true,
      () => false,
    );
    expect(exists).toBe(false);
  });
}
