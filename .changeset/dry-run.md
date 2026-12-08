---
"create-ts-monorepo-starter": minor
---

Add `--dry-run`: it shows what a run would do and creates nothing. It runs every check that only reads and fails the way the real run would, with the same message and exit code; only the pnpm switch check is skipped (`--check` runs it). With `--json` it prints a new `kind`, `planned`, with the files the template would give the project. README "Trying it first" and "For agents" describe it.
