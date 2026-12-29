# Two privacy modes

What a model provider receives on a send depends on the privacy mode. The
server decides the mode and enforces it right before a request leaves for an
external provider (`src/lib/security/privacy-mode.ts`).

## Mode 1: Standard (default)

Aperture runs retrieval itself and sends only the smallest relevant snippets:

- your instruction, your rules for every project, and recent chat;
- the names of the project's files and a symbol map;
- files you attach with @, each cut at 4,000 characters;
- up to six open or recently viewed files, each cut at 2,400 characters;
- files the agent asks to read with its tools, a piece at a time.

The whole project is not dumped into the prompt.

## Mode 2: Enterprise (spec-only)

The model only ever sees specs and instructions written by you, your earlier
messages, and Aperture's own system prompt. Before a request leaves for an
external model provider, the server withholds:

- project files and snippets, the file tree and the symbol map;
- diffs, selections, and the code around the cursor;
- results of the agent's tools, including files it read and script output;
- text files attached to a chat, and pictures;
- what a bot read on GitHub to answer.

Each withheld part is replaced with a note saying so. 0% of raw company data
reaches an external model provider. Tab is off, because it sends the code
around the cursor. External agents are refused, because they are handed the
project's files.

What Enterprise does not change:

- Aperture's server still receives the snapshot of the project for the turn,
  to run tools and checks.
- A model on this computer (Ollama or LM Studio on localhost) is called by the
  browser tab and does not pass through Aperture's server or an outside provider.
- Replay calls no provider.
- Text you paste into your own instruction is something you wrote, and is sent.

## Choosing a mode

- Pick Standard or Enterprise on `/privacy`. The choice is kept in that browser
  and sent with each request (`privacyMode`).
- Lock a whole deployment to Enterprise with
  `APERTURE_PRIVACY_MODE=enterprise_spec_only`. A request cannot switch it back
  to Standard.
- Background jobs started from the browser keep the mode they were started
  with. Scheduled jobs use the deployment's mode.
