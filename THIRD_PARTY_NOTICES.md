# Third-party notices

## Grok App Builder template

Aperture started as a project in Grok App Builder (xAI), and it still runs on
that template's scaffolding. Those files belong to the template, not to this
project. **The MIT License in `LICENSE` does not cover them.** Their terms are
xAI's.

Files that come from the template:

- `AGENTS.md`: instructions for Grok's build agent. Aperture's own notes are
  in `AGENTS.project.md`.
- `.grok/`: the template's skills, references and settings, except
  `.grok/skills/ui-ux-pro-max/` (below).
- `public/__grok/`: the install page and icons for the "Created with Grok"
  badge.
- `server/`: the PWA and share-card middleware.
- `scripts/grok-pwa-*`, `scripts/install-page.html`, `scripts/with-app-env.mjs`,
  `scripts/app-env-plugin.mjs`, `scripts/preview.mjs`,
  `scripts/browser-smoke*.mjs`, `scripts/browser-guard.mjs`,
  `scripts/brand-check*.mjs`, `scripts/preview-thumbnail.mjs`, `startup.sh`.
- The helpers the template pre-wires in `src/lib/` (`auth/`, `app-data/`,
  `db.ts`, `env.server.ts`, `og/`, `preview-host-bridge.ts`,
  `preview-embedder-origin.ts`, `error-component.tsx`) and the template's parts
  of `vite.config.ts`.

Aperture has since changed some of these files. Where a file mixes template
code with Aperture's own changes, only Aperture's changes fall under the MIT
License.

## UI/UX Pro Max skill

`.grok/skills/ui-ux-pro-max/` is a copy of the UI/UX Pro Max skill by Next
Level Builder (https://github.com/nextlevelbuilder/ui-ux-pro-max-skill), under
the MIT License in its own `LICENSE` there. Its `UPSTREAM.md` says which commit
it was copied from and what was left out; the only change is the note on
Aperture at the top of its `SKILL.md`.

## The Agency (team bot roles)

Earlier versions of the team-bot role catalog (`src/lib/bot/roles.ts`) adapted
agents from [The Agency](https://github.com/msitarzewski/agency-agents). The
eight default presets have since been independently authored for Aperture's
team-bot capabilities from a behavioral specification. The original IDs remain
stable, and previously saved focus text is not changed. Historical releases,
existing saved focuses, recorded demo examples, and earlier credited bot-chat
inspirations retain their provenance; this notice does not remove attribution.
The Agency is under the MIT License:

```text
MIT License

Copyright (c) 2025 AgentLand Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## npm dependencies

Every package in `package.json` keeps its own license. `npm ls --all` lists
them, and each package's own `LICENSE` file is in `node_modules/`.
