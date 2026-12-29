# Desktop

- Only Electron main drives the harness. Implement `HarnessPort` through the harness controller.
- Validate IPC input. Derive account and organization scope from the verified session. Check requested organizations against that scope.
- Expose local agent data through `substrateAgentWork`. Use server HTTP for work commands and summaries.
- In bridge tests, isolate the unsafe input. A token containing a newline should pass the length check.
