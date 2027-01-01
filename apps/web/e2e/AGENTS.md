# E2E captures

- Keep screenshot specs temporary and untracked.
- Capture request waterfalls with `bun run test:e2e -- --capture-network e2e/tasks/` or a specific spec. Capture is off by default. The flag forces a real run and bypasses both test caches.
- Read JSON for request timings and server/database metrics. Open HTML for the waterfall. Both are attachments under `apps/web/test-results/`; the generated HTML report links them.
- For one interaction, use the `network` fixture from `test-support/fixtures.ts`. Run the spec with `--force` to avoid a cached result:

  ```ts
  const capture = await network.start({ page });
  capture.mark("Open task");
  // Perform the action and wait for its observable result.
  await capture.save({ name: "open-task" });
  ```

- Use `network.start({ context })` to include all pages in a browser context. Unsaved captures are saved at test teardown, including failures. Saving stops capture; it does not wait for network idle. Long-lived requests stay pending.
- Run-level capture covers the shared `client` fixture and Playwright's default context. For contexts created directly with `browser.newContext()`, start a capture explicitly. Fixture/API setup calls and WebSocket frames are not included.
- Queries, fragments, URL credentials, headers and bodies are omitted. Paths and marker names can still contain private data. Review artifacts before sharing.
- Timings are diagnostic, not stable CI budgets.
