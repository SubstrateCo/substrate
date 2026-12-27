# Desktop application

## Agent work

- Agent execution lives exclusively in `apps/agent-device`. Electron is a shell and supervises the local daemon through `src/device-supervisor`; never import the host, harness runtime, or agent-work storage into main or preload.
- The minimal `substrateLocalDevice` bridge exposes local device status, preferences, reconnect, a folder picker, and an external URL opener. All agent data and commands use the Device API or owner HTTP APIs.
- Discovery does not confer process ownership. Never stop an attached external daemon when Electron closes. Pair only with a verified owner session and preserve account and platform boundaries.
