# Where this skill comes from

UI/UX Pro Max, by Next Level Builder, MIT licensed (`LICENSE` here):
https://github.com/nextlevelbuilder/ui-ux-pro-max-skill

Copied from its `.claude/skills/ui-ux-pro-max/` at commit `95b29e8` (version 2.15.0), on
2026-12-11. Left out: `scripts/tests/` (its own test suite, which runs the scripts in
subprocesses) and `scripts/validate_data.py` (a maintainer's data check the skill never imports).
Nothing else is changed, apart from the "In Aperture" note at the top of `SKILL.md`.

What the scripts do: they read the CSV and JSON files in `data/` and print results. They make no
network calls and run no other programs. They write files only when asked: `--persist` writes
`design-system/<name>/` under `--output-dir` (or the current folder), and `--preview` writes one
HTML file (a temporary one unless a folder is given). Names are reduced to `[a-z0-9_-]`, so they
cannot leave that folder. Python 3, standard library only.

To update: copy the same folder from a newer commit, leave out the same two, keep the note, and
change the commit above.
