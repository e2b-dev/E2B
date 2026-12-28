# @e2b/acp-python

## 0.1.5

### Patch Changes

- Updated dependencies [9012acf]
- Updated dependencies [3740c66]
- Updated dependencies [75a7d66]
  - @e2b/python-sdk@2.68.1

## 0.1.4

### Patch Changes

- Updated dependencies [88b50cf]
- Updated dependencies [ed9ffa6]
- Updated dependencies [776aa8f]
- Updated dependencies [03dda62]
- Updated dependencies [5ade9f0]
- Updated dependencies [c43cb95]
- Updated dependencies [d5dbee8]
- Updated dependencies [bb00968]
- Updated dependencies [b0b52c8]
  - @e2b/python-sdk@2.68.0

## 0.1.3

### Patch Changes

- Updated dependencies [098e725]
  - @e2b/python-sdk@2.67.1

## 0.1.2

### Patch Changes

- Updated dependencies [037dd3c]
- Updated dependencies [4811446]
  - @e2b/python-sdk@2.67.0

## 0.1.1

### Patch Changes

- Updated dependencies [00da275]
  - @e2b/python-sdk@2.66.0

## 0.1.0

### Minor Changes

- 411610e: Add `e2b-acp` for running [Agent Client Protocol](https://agentclientprotocol.com) agents such as goose, OpenCode or Claude Code (through its ACP adapter) inside an E2B sandbox. `AsyncACPAgent(sandbox, command, client)` followed by `await agent.start()` starts the agent over stdin/stdout and connects your ACP client; `client` can also be a function that takes the connection and returns the client. Client filesystem and terminal capabilities are turned off and agent requests for them are rejected, so the agent edits files and runs commands with its own tools in the sandbox.

### Patch Changes

- Updated dependencies [6a729b0]
- Updated dependencies [08c4eeb]
  - @e2b/python-sdk@2.65.0
