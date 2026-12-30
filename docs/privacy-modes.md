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

The model gets three things: what the person typed, in this message and in the
recent ones; Aperture's own rules; and what the model itself wrote in the same
turn. In a chat with a team bot the rules name the repository and hold what the
person told their bots to do.

Each message of a request says of itself what of it may go (`spec` on
`ChatMessage`). One that says nothing is withheld and replaced with a note, so a
part that is added to the prompt later stays on the server until somebody marks
it. That covers:

- project files and their names, snippets, the file tree and the symbol map;
- diffs, selections, and the code around the cursor;
- the project's rules, skills, lessons and saved memory;
- errors, red checks, script output and every other tool result;
- messages the editor writes itself, such as an automatic fix;
- earlier answers, which may come from a turn in Standard;
- text files attached to a chat, and pictures;
- what a bot read on GitHub to answer.

0% of raw company data reaches an external model provider.

What follows from it: Enterprise writes new files from a specification and
answers questions about it. It cannot change code it has not seen. Say what a
request needs in the message itself, because earlier answers do not go along.
Tab and inline edit are off, because they send code. A review is skipped, and
the change stays as it was. External agents are refused, because they are handed
the project's files.

What Enterprise does not change:

- Aperture's server still receives the snapshot of the project for the turn,
  to run tools and checks.
- A model on this computer (Ollama or LM Studio on localhost) is called by the
  browser tab and does not pass through Aperture's server or an outside provider.
- Replay calls no provider.
- What you paste into your own message counts as typed, and is sent. As a second
  lock, lines of 12 characters or more that are in the files of the turn are cut
  out of it, but shorter ones and text from elsewhere are not.

## Choosing a mode

- Pick Standard or Enterprise on `/privacy`. The choice is kept in that browser
  and sent with each request (`privacyMode`).
- Lock a whole deployment to Enterprise with
  `APERTURE_PRIVACY_MODE=enterprise_spec_only`. A request cannot switch it back
  to Standard.
- Background jobs started from the browser keep the mode they were started
  with. Scheduled jobs use the deployment's mode.
