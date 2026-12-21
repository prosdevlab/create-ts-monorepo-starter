# create-ts-monorepo-starter

## 0.8.0

### Minor Changes

- 3913e7e: Bundle template v2.6.0 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.6.0).

  **Security:** generated projects get vite 8.4.4, which fixes [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) (critical). Projects generated with 0.7.0 lock vite 8.3.4 and fail `pnpm audit --audit-level high`, the first step of their own CI; in such a project, run `pnpm update vite -r`.

### Patch Changes

- e373b90: More npm keywords, so npm search finds the package: biome, vitest, changesets, starter, boilerplate, template and cli.

## 0.7.0

### Minor Changes

- c1cc5b4: `--examples none` generates a workspace with no example packages, and the examples question can be answered with none selected. The project passes its own CI with no packages.

### Patch Changes

- b84f7e0: Generated files no longer have double blank lines where example blocks were removed (README.md, AGENTS.md and the CI workflow had one each).
- 7daf69b: The help text now points at the options in this CLI's README (https://github.com/prosdevlab/create-ts-monorepo-starter#options); it used to point at the generated project's README, which doesn't document them. The npm page links to the website, https://ts-monorepo.prosdevlab.com.
- 97df7d2: Bundle template v2.5.3 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.3).

## 0.6.0

### Minor Changes

- bde4961: Add `--dry-run`: it shows what a run would do and creates nothing. It runs every check that only reads and fails the way the real run would, with the same message and exit code; only the pnpm switch check is skipped (`--check` runs it). With `--json` it prints a new `kind`, `planned`, with the files the template would give the project. README "Trying it first" and "For agents" describe it.

## 0.5.1

### Patch Changes

- 03f97a3: Bundle template v2.5.1 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.1). A new project's `biome.json` now names the schema of the Biome it installs, so `pnpm lint` no longer prints a schema-version notice.
- 5330590: Bundle template v2.5.2 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.2). A new project's `.changeset/config.json` sets `"format": false`: with Changesets 3.1.0, its formatter runs Biome by the wrong command, and every `changeset version` failed.

## 0.5.0

### Minor Changes

- 5d736a0: Bundle template v2.5.0 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.5.0).
  
  Generated projects: Dependabot no longer updates `@types/node`, which it had moved at the root to the packages' Node version, and `scripts/types-node.test.ts` fails `pnpm test` when `@types/node` drifts from the Node major it follows.

## 0.4.2

### Patch Changes

- e8e132b: A Ctrl-C while a failed run deletes its temporary folder now reports the failure, with its own exit code, in place of `interrupted` and 130. A failed install keeps its exit 4, pnpm's output and its retry, in the text and in the `--json` object.
  
  The Ctrl-C no longer reports a temporary folder as left behind, and holds back the retry, when its deletion raced the failed run's own and the folder is in fact gone. When pnpm couldn't be stopped but the folder was deleted, the report now says "pnpm may still be running." instead of "pnpm may still be running in it."
- e8e132b: A Ctrl-C while the template is being copied now waits for the copy to stop before deleting the temporary folder. Before, a file operation already in progress could recreate the folder after it was deleted, leaving an empty `.<name>.tmp-…` folder behind while the report said it was removed.
  
  It waits for the copy even when stopping pnpm fails.

## 0.4.1

### Patch Changes

- f939f4d: When pnpm can't switch itself to pnpm 12 and the CLI prints the `Fix:` command that runs pnpm's install script, the path is now quoted for your shell, so a home folder with a space in its name (`C:\Users\Ada Lovelace`) pastes and runs. On Windows, a path that cmd can't quote safely (one containing `%` or `!`) is named instead of given as a command. The `--json` fix, an argument array, is unchanged.

## 0.4.0

### Minor Changes

- 53cee74: `--json` prints one JSON object on stdout for every way a run can end: a created project, `--check`, `--version`, a usage error, a failure, a Ctrl-C and an unexpected error. The object says what the run left on disk, and for a failure, how to fix it and the command to retry it when that is safe. The exit codes are the same as without `--json`, all text goes to stderr, and `--json` never asks a question. `--help` still prints its text. The README's "For agents" section has the contract.
  
  When stdout isn't a terminal, a run now prints `add --json for machine-readable output` as its first line on stderr.

### Patch Changes

- 53cee74: An unexpected error before a run starts (detecting pnpm for `--check`, or reading your git name) now prints `✗` with its message and exits 1, like any other failure. Before, it printed a stack trace.
- 53cee74: A Ctrl-C before the project starts or during `--check` now prints `Cancelled. Nothing was written.`, stops pnpm and everything it started, removes the temporary `ctms-pnpm-*` folder, and exits with 130. Before, the process died by the signal and left that folder in the system temp folder. A Ctrl-C while the CLI checks that pnpm can switch versions also removes that folder now. A Ctrl-C after the run has finished and printed its result exits with that result's code.
- 53cee74: Credentials in the pnpm and git output the CLI quotes are now hidden: a URL's user and password (the user is often a token, as in `https://<token>@github.com`), npm's `_authToken`, `_auth` and `_password` values (also in JSON form, as Node prints an object, and as environment variables), `Authorization` headers (Bearer, Basic and token, also in JSON form), and npm, GitHub and GitLab tokens show as `***`. Lines longer than 2,000 characters are cut. This covers the last lines shown when an install fails, the lines quoted when pnpm can't switch versions, and git's warnings.
- 53cee74: A failed install, or a run you stopped with Ctrl-C, now ends with the command to run it again (`npm exec --yes create-ts-monorepo-starter@<this version> -- ...`, which works however you started the CLI), when that is safe: only when nothing was changed, with no backup and no leftover folder. The command is rebuilt from what the run used, including your answers to the questions, so `--force` appears only while the folder still has files to move aside. The folder is written as a full path, so the line retries the same folder wherever it is pasted. Arguments a shell would expand, such as `%` or `=`, are quoted. On Windows, a folder name containing `%`, `!`, `"` or a control character gets no retry line, because cmd can't quote them.

## 0.3.0

### Minor Changes

- 741f616: A failed install now exits with 4 instead of 1, so a script can tell it from other failures. Retrying may work: nothing was created. The message is unchanged. Every other exit code stays the same.

### Patch Changes

- 741f616: When a failed run can't delete its temporary folder, the message now names it.
- 741f616: After a Ctrl-C, the message names the backup folder the run actually used, including its `-1` suffix when that name was already taken.
- 741f616: A Ctrl-C during an in-place backup, before any file moved, removes the empty backup folder the run created.

## 0.2.1

### Patch Changes

- cda8557: With a pnpm older than 10.26, the CLI now exits with 3 and creates nothing, and prints the upgrade command, as `--check` does. Before, it reported the problem but exited 0 and created a project whose lockfile still named the template's `@monorepo/` packages, so its first `pnpm install --frozen-lockfile` failed.

## 0.2.0

### Minor Changes

- b96a1ce: Bundle template v2.4.0 (https://github.com/prosdevlab/ts-monorepo-starter/releases/tag/v2.4.0). Generated projects check that every changeset parses: CI runs `pnpm check:changesets` after Lint, so a malformed changeset fails its own pull request instead of the release after merge.

## 0.1.1

### Patch Changes

- ced2af3: Check that pnpm can switch to the template's pnpm before creating anything. When the switch fails, the CLI exits with 3, creates nothing, and prints the command that fixes it. `--check` runs only this check.
