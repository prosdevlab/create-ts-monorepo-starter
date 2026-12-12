# create-ts-monorepo-starter

[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13-brightgreen.svg)](https://nodejs.org/)
[![npm](https://img.shields.io/npm/v/create-ts-monorepo-starter.svg)](https://www.npmjs.com/package/create-ts-monorepo-starter)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A command-line tool that creates a TypeScript monorepo from the
[ts-monorepo-starter](https://github.com/prosdevlab/ts-monorepo-starter) template: pnpm workspaces, Turborepo, Biome,
Vitest, Changesets, and a CI that publishes to npm with provenance and no stored token. You pick which examples to
keep, and get a project that passes its own CI on the first commit.

Website: [ts-monorepo.prosdevlab.com](https://ts-monorepo.prosdevlab.com)

![Running npm create ts-monorepo-starter@latest: choosing a folder, the @acme scope and the lib and cli examples, then installing and committing](docs/demo/demo.gif)

## Requirements

- **Node.js 22.13 or later** runs the CLI. Start it with npm or pnpm.
- **pnpm 12** is needed to work in the generated project: building, testing and the git hooks. If pnpm isn't installed, the
  CLI fetches it for the first install. Details are under [pnpm](#pnpm).

## Usage

```bash
npm create ts-monorepo-starter@latest my-tools
pnpm create ts-monorepo-starter my-tools
```

For scripts, CI and coding agents, pass everything up front and skip the questions:

```bash
npm create ts-monorepo-starter@latest my-tools -- -y --scope @acme --examples lib,cli
cd my-tools
pnpm build && pnpm test
```

With npm, put `--` before the options. pnpm passes them through without it.

Scripts and agents that read the result should add `--json`: see [For agents](#for-agents).

- **What it asks:** the folder, then "Use the recommended setup?". Only if you answer No does it ask for the npm scope, the
  examples, git and the install.
- **What it does:** checks that your pnpm can switch to the template's pnpm, copies the template, renames the scope,
  removes the examples you didn't pick, runs `git init`, installs, and makes the first commit. If git has no `user.name` or `user.email`, it stages the files and tells you
  instead.
- **Without prompts:** `-y` accepts every default and asks nothing. So does a run where stdin or stdout isn't a terminal.
  Both need the folder argument, or the CLI stops with a usage error.
- **Existing folders:** a folder that already exists and isn't empty is refused. `--force` moves it aside to
  `<folder>.backup-<date>` first. Nothing you own is deleted.
- **Stopping it:** Ctrl-C before the final move leaves nothing behind. If you stop it later, the CLI says what's left.

### Trying it first

`--dry-run` shows what the same command would do, and changes nothing next to the folder: it creates and moves no
folder, and runs neither `git init` nor the install.

```bash
npm create ts-monorepo-starter@latest my-tools -- -y --dry-run
```

It runs every check that only reads, and fails the way the real run would: a folder that isn't empty without
`--force`, or a pnpm too old to use, gives the same message and [exit code](#exit-codes). Exit code 0 means the real
run would get past every one of those checks. It prints the package name and scope, the examples, whether the folder
would be moved aside, what git and the install would do, and how many files the template would give the project.

To count those files it copies the template into a folder in the system temp folder, then deletes it. Its git
commands only read: `git rev-parse`, `git --version` and `git config`.

What a dry run can't predict, so a real run can still go differently:

- **Whether your pnpm can switch to the template's pnpm.** That check can download pnpm; run `--check` for it. A real
  run that fails it stops with exit code 3.
- **A git identity set for some folders only** (`includeIf "gitdir:..."` in your git config). The real run reads it
  inside the new repository; a dry run, which creates none, can't.
- **A `git init` that fails,** such as with git older than 2.28. The real run still creates the project, with a
  warning.

`--dry-run` and `--check` can't be combined.

### Options

| Flag | What it does | Default |
| --- | --- | --- |
| `[folder]` (first argument) | The project folder, which also names the package | required with `-y` or without a terminal |
| `--scope <@name>` | npm scope; lowercased, `@` added if missing; letters, digits, `-`, `.` and `_` only | `@` + the folder's package name |
| `--examples <list>` | `lib`, `cli`, `web`, comma-separated; or `none`, for a workspace with no packages | all three |
| `--no-git` | Don't initialize git (skipped anyway inside a git repository) | git init and a first commit |
| `--no-install` | Don't install dependencies; the lockfile is still updated | install |
| `--force` | Move a non-empty folder aside first | refuse (asks when interactive) |
| `-y`, `--yes` | Accept every default, ask nothing | ask |
| `--check` | Check that your pnpm can switch to the template's pnpm, and create nothing | |
| `--dry-run` | Show what a run would do, and create nothing ([Trying it first](#trying-it-first)) | |
| `--json` | Print one JSON object on stdout, and everything else on stderr; implies `-y` ([For agents](#for-agents)) | text |
| `-h`, `--help` | Show the help | |
| `-v`, `--version` | Show the CLI and template versions | |

The package name comes from the folder's name, with unsafe characters turned into `-`: `My Tools` becomes `my-tools`. A
name with nothing valid left is rejected. At the prompt, pressing Enter uses `my-ts-monorepo`.

### Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Done (with `--check`: ready) |
| 1 | Something failed; the message says what, and where any of your files are |
| 2 | Usage error: a flag, the folder or the scope |
| 3 | Your pnpm needs fixing first; nothing was created, and the message says what to run |
| 4 | The install failed; retrying may work. Nothing was created |
| 130 | Interrupted, or a question cancelled |

## For agents

`--json` makes the result machine-readable. Run it like this:

```bash
npm exec --yes create-ts-monorepo-starter@latest -- --json -- my-tools
pnpm dlx create-ts-monorepo-starter my-tools --json
```

The first `--` ends npm's own options: `-y` and `--scope` are npm options too, so without it npm takes them.

The rules:

1. With `--json`, stdout carries exactly one JSON object followed by a newline, except with `--help`, which prints its text. Everything else goes to stderr.
2. The exit code is the same as without `--json`. `ok` is `true` exactly when the exit code is 0.
3. `schemaVersion` is an integer, starting at `1`. It goes up only for a breaking change: a field removed or renamed, a type changed, or a value's meaning changed. A new field, or a new `code`, `kind`, `scope` or `git` value, does not raise it.
4. Consumers ignore fields they don't know and accept values they don't know.
5. Paths are absolute. `project.folder` is the argument as given.
6. Commands are argument arrays (`argv`), never shell strings, each with the folder to run it in.
7. `--json` implies `-y`: it never prompts.

Every object has `schemaVersion`, `ok`, `kind` (`created`, `planned`, `checked`, `version` or `failed`) and
`cli: { version, template: { tag, commit } }`. A created project looks like this:

```json
{
  "schemaVersion": 1,
  "cli": { "version": "0.6.0", "template": { "tag": "v2.5.2", "commit": "<sha>" } },
  "ok": true,
  "kind": "created",
  "project": {
    "path": "/home/me/work/my-tools",
    "folder": "my-tools",
    "name": "my-tools",
    "scope": "@my-tools",
    "examples": { "kept": ["lib", "cli"], "removed": ["web"] }
  },
  "git": "committed",
  "install": { "ran": true, "seconds": 12 },
  "pnpm": { "found": "10.28.0", "pinned": "12.15.0" },
  "left": { "target": "complete" },
  "warnings": [],
  "next": [
    { "argv": ["pnpm", "build"], "cwd": "/home/me/work/my-tools" },
    { "argv": ["pnpm", "test"], "cwd": "/home/me/work/my-tools" }
  ],
  "checklist": [{ "item": "Previews on every PR: ...", "readme": "Preview Packages" }]
}
```

- **`kind: "checked"`** (`--check`) has `pnpm` and `warnings`. **`kind: "version"`** (`--version`) has nothing more.
- **`kind: "planned"`** (`--dry-run`) means nothing was created. Never treat it as `created`. It has `project`,
  `pnpm` and `warnings` as a created project would, and:
  - **`target`**: the folder as the dry run found it: `missing`, `empty`, or `not-empty`, which appears only with
    `--force` and means the real run would move it aside first.
  - **`git`**: what the real run would do: `commit`, `init-only` (no git identity: it would stage the files without
    committing), `inside-repo`, `no-git` or `off`.
  - **`install`**: `{ "with": "pnpm" | "npm-exec", "lockfileOnly": boolean }`. `npm-exec` means no pnpm was found, so
    the real run would install with a temporary pnpm through `npm exec`.
  - **`pnpm.switch`**: `not-checked`. A dry run never runs the switch check; `--check` does.
  - **`files`**: every file the template gives the project, before git and the install add theirs: relative to
    `project.path`, with `/` on every system, sorted.
  - **`warnings`**: the warnings the real run would give, such as a missing git identity.

  A dry run that fails is an ordinary failure, with the same `error.code` and exit code as the real run, and no `left`.
- **`pnpm.found`** is the pnpm on this machine, or `null` when there is none. `pinned` is the version the template uses.
- **`git`** is `committed`, `no-identity`, `no-git`, `inside-repo`, `off` or `failed`. `no-identity`, `no-git` and
  `failed` also add a warning.
- **`warnings`** and **`error`** are problems: a `code`, a `title`, `lines` of detail, and `fixes`. A fix is a command,
  `{ "argv": [...], "scope": ... }`, or a page to read, `{ "see": "<url>", "scope": ... }`. The scope says what the fix
  changes: `project`, `user` (your own tools, such as a global pnpm) or `system` (the machine). Show a person any fix whose scope
  isn't `project` before running it.
- **A failure** (`ok: false`, `kind: "failed"`) has an `error` whose `code` says what failed: `usage`,
  `target-not-empty`, `cancelled`, `pnpm-too-old`, `pnpm-switch-failed`, `install-failed`, `lockfile-changed`,
  `backup-failed`, `move-failed`, `interrupted` or `unexpected`. `install-failed` adds `output`, the last 20 lines of
  pnpm's output with credentials removed, each cut to 2,000 characters. The pnpm failures add `required` and `found` versions.
- **`left`** says what the run left on disk: `target` (the folder: `missing`, `empty`, `unchanged`, `partial`,
  `complete`, `split` or `unknown`), and `backup` and `temp` when those folders exist. `running: true` means pnpm may
  still be running. `left` is absent when the run never reached the disk.
- **`retry`** appears only when running the same command again is safe: the failure is one a retry can fix, and nothing
  on disk changed. Its `argv` has no launcher: append it as is to `npm exec --yes create-ts-monorepo-starter@<cli.version> --`
  or `pnpm dlx create-ts-monorepo-starter@<cli.version>`, and run that in `retry.cwd`. `cli.version` is the
  object's own, so the retry runs the same CLI and template. A retry may carry `--force` when the folder was
  to be replaced; nothing is deleted, the folder is moved aside.

The exit codes are the [same as without `--json`](#exit-codes):

| Code | `error.code` |
| --- | --- |
| 0 | none: `ok` is `true` |
| 1 | `target-not-empty`, `lockfile-changed`, `backup-failed`, `move-failed`, `unexpected` |
| 2 | `usage` |
| 3 | `pnpm-too-old`, `pnpm-switch-failed` |
| 4 | `install-failed` |
| 130 | `interrupted`, `cancelled` |

Through `pnpm dlx`, a Ctrl-C from a terminal exits 1: pnpm gets the signal too and exits with its own code. The object
still has `error.code` `interrupted`, so read the code from the object. `npm exec` passes the CLI's 130 through.

Without `--json`, when stdout isn't a terminal, a run prints `add --json for machine-readable output` as its first line
on stderr. `--help`, `--version` and usage errors don't.

## What you get

A pnpm 12 monorepo with the template's toolchain, CI, release workflow and docs, plus up to three example packages:

- **`lib`** (`packages/shared` and `packages/lib`): a library that depends on a core package, with a service and a logger.
  `shared` always comes with it.
- **`cli`** (`packages/cli`): a command-line package with a `bin`, built for Node.
- **`web`** (`packages/web`): a browser library, usable from a script tag and as an ES module, with browser tests, a size
  limit and accessibility checks.

Nothing publishes until you opt in; the generated README says how, and the CLI's closing checklist lists each step.

### pnpm

The generated project needs pnpm 12, which brings its own pinned Node.js. The CLI itself runs on Node 22.13 or later,
started with npm or pnpm:

- pnpm 10.26 or newer switches itself to pnpm 12 for the project. The CLI tries that switch before it creates anything;
  if the switch fails, it exits with 3, creates nothing, and prints what to run. `--check` runs only this check.
- A known failure: pnpm downloads pnpm 12 but doesn't run its install script, and reports `Failed to switch pnpm to
  v12... Looks like pnpm CLI is missing at ".../bin" or is incorrect`. Running that script fixes it:
  `node <the folder before /bin>/node_modules/pnpm/install.js`. The CLI prints the exact command.
- No pnpm: the CLI installs with `npm exec` and says that commits need pnpm, with the command to install it.
- pnpm older than 10.26: the CLI exits with 3, creates nothing, and prints the upgrade command, because such a pnpm
  can't switch itself to pnpm 12 (pnpm 9 would also ignore the pinned pnpm and rewrite the lockfile).

## Template version

Each release bundles one release of the template, so you get exactly what that release was tested with, offline.
`create-ts-monorepo-starter --version` prints both versions, and the first commit's message names them. A weekly check
tells the maintainers when a new template release is out.

## Problems and security

Report a bug or ask a question in [this repository's issues](https://github.com/prosdevlab/create-ts-monorepo-starter/issues).
Report a vulnerability privately, as [SECURITY.md](SECURITY.md) describes. A problem in the generated project's own code
belongs to the [template](https://github.com/prosdevlab/ts-monorepo-starter), which is where its files come from.

## Contributing

Working on the CLI itself? [CONTRIBUTING.md](CONTRIBUTING.md) covers the setup, tests, releases and dependency rules. The
design is in [docs/design.md](docs/design.md) and the plans are in [docs/plans](docs/plans).

## License

[MIT](LICENSE)
