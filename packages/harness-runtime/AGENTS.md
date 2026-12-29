# Harness runtime

- Import only `@substrate/contracts/harness-runtime` and generic utilities. Receive tools through `ToolProvider` and instructions through `configure`. Keep product policy outside adapters.
- Resolve main folders with `resolveAgentDirectory`. Preserve existing assignments. Require `additionalDirectories` support for workspace sessions. Never write setup files into workspaces or initialize Git.
- Keep the keeper folder outside the agent folder. Supply only keeper tools, no managed skills or instructions. Prefer `memoryModel` when configured.
- Cite SDK or protocol evidence beside capability flags. Leave unverified flags false. Set titles only on supported new sessions; tolerate failure.
- Emit canonical `HarnessEvent`s. Keep native payloads inside adapters. Use null `turnId` outside turns. Keep the managed prefix byte-stable within each epoch.
- Bind opaque context through the provider for one turn. Reject tools, permissions and questions outside live turns. Route interactive and unattended requests through the same host path.
- Interrupts must emit a terminal event or `session.closed`. Close every open session on worker exit.
- Test cancellation during execution. Verify child termination and listener cleanup.
