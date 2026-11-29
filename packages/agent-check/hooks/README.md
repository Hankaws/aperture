# Stop hooks for Aperture Agent Check

Copy one of these configs into your repository so the agent is sent back
**once** when a change is red, and can fix it before it finishes. The hook
runs `npx aperture-agent-check hook --adapter …`, which checks the working
tree against `--base` (default `origin/main`).

Install the CLI first, or let `npx --yes` fetch it. Until the package is on
npm, build it from source as the [Agent Check README](../README.md#install)
shows and point the hook command at `dist/index.cjs`. Once it's published:

```bash
npm install -D aperture-agent-check
```

If you install it, you can drop `--yes` and use the local bin. Pass the same
flags as the CLI (`--base`, `--cwd`, `--no-tests`, `--timeout-minutes`).

Each adapter follows that product's official hook protocol. The CLI does not
send the agent back a second time on the same turn (`stop_hook_active` or
Cursor's `loop_count`).

## Claude Code

Official docs: [Hooks reference](https://code.claude.com/docs/en/hooks),
[Stop hook example](https://code.claude.com/docs/en/best-practices).
A `Stop` hook in `.claude/settings.json` runs when Claude tries to end a
turn. Exit code 2 prevents the stop, and stderr is the reason Claude sees.

Copy `claude/settings.json` to `.claude/settings.json` at the repository
root (or merge the `hooks.Stop` entry into a file you already have).

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes aperture-agent-check hook --adapter claude"
          }
        ]
      }
    ]
  }
}
```

If the hook blocks eight stops in a row with no tool call between them,
Claude Code ends the turn anyway. This CLI already stops after one send-back.

## Cursor

Official docs: [Hooks](https://cursor.com/docs/hooks). A `stop` hook in
`.cursor/hooks.json` runs when the agent loop ends. Returning a non-empty
`followup_message` submits that text as the next user message. `loop_limit`
caps automatic follow-ups (default 5); this config sets it to 1.

Copy `cursor/hooks.json` to `.cursor/hooks.json`.

```json
{
  "version": 1,
  "hooks": {
    "stop": [
      {
        "command": "npx --yes aperture-agent-check hook --adapter cursor",
        "loop_limit": 1
      }
    ]
  }
}
```

The hook only follows up when the turn `status` is `"completed"`. It does
nothing on `"aborted"` or `"error"`.

## Codex

Official docs: [Hooks](https://learn.chatgpt.com/docs/hooks). Codex reads
`.codex/hooks.json` in a trusted project. A `Stop` hook can continue the
turn by exiting 0 and printing `{"decision":"block","reason":"…"}` on
stdout (plain text is invalid for this event). You can also exit 2 and
write the reason to stderr.

Copy `codex/hooks.json` to `.codex/hooks.json`. New or changed hooks must
be reviewed and trusted in the Codex CLI with `/hooks` before they run.

```json
{
  "description": "Send the agent back once when Aperture Agent Check is red.",
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "npx --yes aperture-agent-check hook --adapter codex",
            "statusMessage": "Aperture Agent Check"
          }
        ]
      }
    ]
  }
}
```

## GitHub Copilot

Official docs: [Hooks for GitHub Copilot](https://docs.github.com/en/copilot/concepts/customizations/hooks),
[Hooks reference](https://docs.github.com/en/copilot/reference/hooks-reference).
Copilot CLI and Copilot in the cloud load repository hooks from
`.github/hooks/*.json`. An `agentStop` hook can force another turn with
`{"decision":"block","reason":"…"}`. The runtime ignores further blocks
after eight consecutive continuations.

Copy `copilot/aperture-agent-check.json` to
`.github/hooks/aperture-agent-check.json`.

```json
{
  "version": 1,
  "hooks": {
    "agentStop": [
      {
        "type": "command",
        "command": "npx --yes aperture-agent-check hook --adapter copilot",
        "timeoutSec": 600
      }
    ]
  }
}
```

Copilot CLI also reads personal hooks from `~/.copilot/hooks/*.json`. Cloud
agent jobs only see `.github/hooks/*.json` in the cloned repository.
