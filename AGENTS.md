# AGENTS.md

This repository builds `create-ts-monorepo-starter`, a CLI that generates TypeScript monorepos from the [ts-monorepo-starter](https://github.com/prosdevlab/ts-monorepo-starter) template: `pnpm create ts-monorepo-starter my-tools` (or `npm create ts-monorepo-starter@latest my-tools`). The design and plans are in `docs/`. `README.md` is for people using the CLI; `CONTRIBUTING.md` covers developing it. The repository itself was created from that template and keeps its toolchain. `CLAUDE.md` imports this file, so these instructions are the single source for every agent.

## Project Overview

A modern TypeScript monorepo using pnpm workspaces, Turborepo for build orchestration, Biome for linting/formatting, Vitest for testing, and Changesets for versioning. Nothing publishes until a repository opts in with a repository variable: `NPM_PUBLISH` for npm, `PKG_PR_NEW` for PR previews. Nothing publishes by accident.

**Tech Stack:**

- Package manager: pnpm 12.15.0 (pinned via `packageManager`)
- Language: TypeScript 7.0.2, with a Node 22 preset in `packages/cli` (`@tsconfig/node22`)
- Build: `tsc`, then Rollup
- Build system: Turborepo
- Linter/Formatter: Biome
- Testing: Vitest 5 (run from root)
- CI/CD: GitHub Actions (separate CI and Release workflows)
- Versioning: Changesets
- Node.js for development: >= 26 (LTS; `devEngines.runtime` pins 26.12.1: pnpm downloads it locally, and CI reads the same version from package.json)
- Node.js for the published package: >= 22.13 (`engines.node`); CI runs the unit tests on Node 22, 24 and 26, on Linux, macOS and Windows

## Repository Structure

```
packages/cli/
├── src/                   # the CLI, one module per concern (map below)
├── test/                  # unit tests, one file per module (args.test.ts tests args.ts, ...)
│   └── e2e/               # generates real projects and runs their CI (pnpm test:e2e)
├── scripts/               # fetch-template.mjs (bundles the template at build time), check-package.mjs,
│                          # check-template-release.mjs (the weekly release check)
├── template-version.json  # the template release the build bundles: tag and commit
└── rollup.config.js       # bundles build/cli.js and @clack/prompts into dist/cli.js; no runtime dependencies
```

`docs/demo/` holds the README's recorded demo (`vhs docs/demo/demo.tape`, CONTRIBUTING.md "The README Demo").

### How a run works, module by module

In the order a run touches them:

- `cli.ts`: the bin entry; it only calls `start`.
- `start.ts`: calls `main` and sets `process.exitCode`; it never calls `process.exit()`, so output flushes. An error
  nothing caught goes to `crashed`. Under `--json`, a failed write to stderr is ignored, so a reader that goes away
  can't crash the run before stdout gets its object.
- `main.ts`: `execute` parses the arguments, asks the questions when interactive, builds the plan, calls `run` and returns an
  `Outcome`; `main` prints it and returns its exit code. Exit codes: 0 done, 1 failure, 2 usage error, 3 toolchain (pnpm needs fixing, nothing created),
  4 install failed, 130 interrupted. `--check` runs only the pnpm check.
- `outcome.ts`: the `Outcome` of a run, the error codes, `exitCode` (the one place exit codes are decided) and `codeOf`.
- `report.ts`: `renderText` prints an `Outcome` as text, with the `Retry:` line (the folder as a full path; on Windows, no
  line for an argument cmd can't quote); `failureFrom` turns an error into a failure.
- `retry.ts`: `retryStep`, the command that runs a failed run again, offered only when the disk shows nothing changed.
- `json.ts`: the `--json` contract: `JsonResult`, `toJson` (an explicit mapping from `Outcome`, so internal types never
  reach stdout), `SCHEMA_VERSION`, and the objects for `--version` and a crash. README "For agents" states the rules.
- `emit.ts`: writes the JSON object to stdout synchronously and in full (`writeAll`), and `crashed`, the last resort
  for an error nothing caught.
- `redact.ts`: removes credentials from pnpm's and git's output before it is printed or reported.
- `args.ts`: `parseArgv` (`node:util` `parseArgs`) into `Options`; the `lib`, `cli`, `web` example list; `wantsJson`,
  which reads `--json` from the raw arguments, so an argument that doesn't parse still gets an object.
- `names.ts`: folder to package name, and scope normalization.
- `ui.ts`: the prompts (`createAsk`, @clack/prompts), two outputs (clack for terminals; plain for pipes, CI and
  `NO_COLOR`), the help and version text, the quoting for pasted commands (`shellQuote`, `quoteArg`, `cmdUnsafe`; the
  `Retry:` and `Fix:` lines use them), and `nextSteps`, the commands after a created project (the text checklist
  and the `--json` `next` field both use it).
- `dryrun.ts`: `--dry-run`. `dryRun` predicts `run` without changing anything next to the target: the same read-only
  checks (pnpm, git, the folder), a too-old pnpm fails as in a real run, and the files are generated in the system temp
  folder, listed and removed; a Ctrl-C stops that copy and waits for it (`main`'s guard, `copy`). It never runs the
  pnpm switch check, which can download pnpm. Its git checks run from the nearest folder that exists.
- `run.ts`: the orchestration: generate into a temporary folder, `git init`, install, lockfile check, first commit,
  then move into place. `leftBehind` says what a failed or interrupted run left, from the phase and a read of the disk.
- `template.ts`: where the bundled template is (`dist/template`), its version, the pnpm version from its
  `packageManager`, and the dotfile renames (`_gitignore`).
- `generate.ts`: copies the template; removes unpicked examples and template-only files; applies markers; renames
  `@monorepo/` to the scope; rewrites the identity lines (README, LICENSE). Throws `Template changed: ...` when an
  expected line is missing. Once its `signal` is aborted, it starts no new file call and rejects.
- `markers.ts`: removes `example:NAME` and `template-only` blocks, with the same patterns as the template's
  `scripts/check-examples.mjs`.
- `pnpm.ts`: detects pnpm, checks before anything is generated that it can switch to the template's pnpm
  (`checkSwitch`; a failure is a `ToolchainError` whose lines say what to run), and picks the install command (pnpm, or `npm exec` with the template's pnpm when none is
  installed; pnpm older than 10.26 is refused). Runs child processes, and stops them and their children on interrupt.
  `checkSwitch` reports its temporary folder through `onDir`, so an interrupt handler can remove it.
- `lockfile.ts`: `assertLockfileSubset`. The install may remove lockfile entries but never add one.
- `git.ts`: whether the folder is inside a repository, the git identity, init and the first commit.
- `workspace.ts`: temporary and backup paths, the move into place, `onSignals`, and the interrupt handler (`onInterrupt`),
  which `run` uses during the run and `main`'s guard uses before it and during `--check`.

### Rules that keep users safe

Each of these is tested. Don't change one without a test that shows the new behavior:

- **Nothing touches the user's folder until the end.** Everything happens in a temporary sibling folder
  (`.<name>.tmp-<hex>`, same volume so the final rename is atomic). An existing folder is moved aside only at the final
  step, and only with `--force` or a Yes; it's never deleted. On failure the temporary folder is removed.
- **Interrupts leave nothing half-done.** SIGINT, SIGTERM and SIGHUP stop pnpm and everything it started (its process
  group; `taskkill /T` on Windows), stop the template copy and wait for it (up to 5 seconds), remove the temporary folder and `checkSwitch`'s folder, and report what's left.
  Child processes run detached for this reason. Once a backup path is picked, a rename to it may still be in flight, so
  a Ctrl-C then reports the target as `unknown`, never `unchanged`, and offers no retry. A Ctrl-C after the run has
  failed, while it cleans up, reports that failure with its own exit code.
- **The installed lockfile is a subset of the template's.** Installs run with `--no-frozen-lockfile` (a `CI` variable
  would otherwise make every install fail), so `assertLockfileSubset` is the guard: a version the template didn't test
  never lands.
- **Windows command lines are built by hand.** A bare command name stays unquoted (a quoted one breaks `%~dp0` in npm's
  `.cmd` shims); arguments containing `%`, `"` or a trailing `\` are rejected, because cmd.exe can't quote them
  safely; cmd's 9009 maps to 127, "command not found".
- **A failed first commit only warns.** The files are generated and correct, so the project still moves into place.
- **The first commit uses `--no-verify`.** The generated pre-commit hook runs typecheck, which in a generated project
  needs a build first; this repository's e2e tests already run that project's full CI on the same output.

## Setup Commands

```bash
# Install dependencies (required first step)
pnpm install

# Build: tsc, Rollup and the template bundle (required before pnpm test)
pnpm build

# Lint all packages
pnpm lint

# Type check (no build needed)
pnpm typecheck

# Run the unit tests from the root (needs pnpm build: some tests run dist/cli.js)
pnpm test

# Watch mode for tests
pnpm test:watch
```

```bash
# Pack each package as it would publish and check its layout (publint)
pnpm check:packages

# Unused files, exports and dependencies, and undeclared dependencies (knip; no build needed)
pnpm check:unused

# Every changeset parses the way the release will read it, and names a package in this repo
pnpm check:changesets

# Clean all build outputs
pnpm clean
```

## Development Workflow

```bash
pnpm -F create-ts-monorepo-starter build   # the same as pnpm build: there is one package
pnpm -F create-ts-monorepo-starter dev     # tsc --watch into build/ (no bundle; run pnpm build before testing)
pnpm test markers                          # only the test files whose path matches "markers"
pnpm test:watch
```

## Testing Instructions

Tests use Vitest with a centralized configuration at the root (`vitest.config.ts`); `pnpm test` runs from the root.

- Unit tests live in `packages/cli/test/`, one file per module: `test/markers.test.ts` tests `src/markers.ts`. Import
  from `../src/<module>`.
- `bin.test.ts`, `cli.test.ts` and `pack.test.ts` run the built `dist/cli.js` or pack the package, so `pnpm build`
  must run before `pnpm test`.
- Modules take their side effects as parameters (`exec`, `prompts`, `cwd`, `generate`, ...), and tests pass fakes.
  Follow that pattern instead of mocking modules.
- `packages/cli/test/e2e/` is separate (`vitest.e2e.config.ts`, `pnpm test:e2e`): it needs the network and takes
  minutes.

## Before Calling Work Done

Run the same sequence CI runs, in this order, and report any failure with its output:

```bash
pnpm install --frozen-lockfile
pnpm audit --audit-level high
pnpm lint
pnpm check:changesets
pnpm check:unused
pnpm build
pnpm typecheck
pnpm test
pnpm check:packages
```

`pnpm test:e2e` is also part of CI (it needs the network and takes minutes), so run it, after `pnpm build`, when you
touch generation, markers, the template bundle or the CLI's install steps. `E2E_SUBSETS=lib,cli` runs fewer combinations.

A partial run is not done. If you changed a workflow, also lint it with [actionlint](https://github.com/rhysd/actionlint)
and audit it with [zizmor](https://docs.zizmor.sh/) (`zizmor .github/workflows`); CI fails on any zizmor finding.

## Code Style

- TypeScript strict mode enabled
- Biome handles linting and formatting (config in `biome.json`)
- Run `pnpm lint` to check, `pnpm format` to auto-fix
- Conventional Commits enforced via Commitlint
- Git hooks (Husky): **pre-commit** runs Biome with fixes on staged `.ts`/`.js` files and re-stages them, so a commit can rewrite your files; then `pnpm typecheck`. **commit-msg** runs commitlint.

**Commit message format:**

```
type(scope): description

# Examples:
feat(api): add new authentication method
fix(core): resolve import path issue
chore: update dependencies
```

## CI/CD Workflows

### CI Workflow (`.github/workflows/ci.yml`)

- Triggers: Push to main OR Pull Request to main
- Node version: read from `package.json` (`devEngines.runtime` pins 26.12.1)
- Steps: Install → Audit → Lint → Unused code → Build → Typecheck → Test → Package checks
- `compat` job: build, then the unit tests on Node 22, 24 and 26 × Linux, macOS, Windows, plus Node 22.13.0 (the `engines.node` floor) on Linux. It calls Vitest with `node` directly,
  because pnpm would run it on the pinned Node 26
- Least-privilege `permissions`; every action pinned to a commit SHA with the version in a comment
- `workflows` job: zizmor (version pinned in `ZIZMOR_VERSION`, raised by hand) audits every workflow and fails on
  any finding. Suppress one only with an inline `# zizmor: ignore[rule]` and a comment saying why it doesn't apply
- A new push to a PR cancels that PR's older run; runs on `main` always finish, because they release
- `preview` job: publishes the package as an installable preview (pkg.pr.new) for pushes to main and same-repo PRs,
  and comments the install commands on the PR. Runs only when the repository variable `PKG_PR_NEW` is `true`, never
  for fork PRs, and uses no token: the pkg.pr.new GitHub App authenticates the run
- `e2e` job: generates projects (`pnpm test:e2e`) with the built CLI (every combination of examples on Linux, the
  all-examples project on Windows) and runs each project's own CI
- `fresh-machine` job: runs the built CLI with `-y` on Linux, macOS and Windows with no pnpm, pnpm 9 and pnpm 10
  (`test/e2e/fresh-machine.mjs`), then runs the packed tarball through `npm exec` and `pnpm dlx` (`test/e2e/launchers.mjs`):
  each prints only the CLI's JSON on stdout, the same object and exit code as a direct run (README "For agents"). One
  machine, with no pnpm, runs that again with npm 12

### Template Main Workflow (`.github/workflows/template-main.yml`)

- Triggers: weekly (Monday 06:00 UTC) and by hand; `contents: read` only
- Fails when the template's latest release differs from `packages/cli/template-version.json`
  (`packages/cli/scripts/check-template-release.mjs`), then still builds with `TEMPLATE_REF=main` and runs `pnpm test:e2e`

### Release Workflow (`.github/workflows/release.yml`)

- Triggers: called by CI's `release` job (`workflow_call`) on pushes to main, after every other CI job passes; or a
  manual run on main. Never `workflow_run`: it also fires for fork PRs from a branch named main, running their code
  with write access
- Four jobs: select-mode → version (opens the version PR) or pack → publish
- Publishes with npm trusted publishing (OIDC): no npm token exists; only the `publish` job has `id-token: write`
- **Never publishes by default:** `pack` and `publish` run only when the repository variable `NPM_PUBLISH` is `true`
- To enable publishing: see CONTRIBUTING.md "Setting Up npm Publishing" (trusted publisher on npmjs.com, `npm` environment)

## Taking a New Template Release

The weekly `template-main.yml` fails with `Template vX.Y.Z is out; run pnpm update-template` when the template has a
newer release. Claude Code has a skill for this, `.claude/skills/update-template`; the steps are the same without it:

1. `pnpm update-template` (or `pnpm update-template vX.Y.Z`). It pins the tag and its commit in
   `packages/cli/template-version.json`, adds `.changeset/template-vX-Y-Z.md` (patch for a template patch release,
   otherwise minor; users get the new template only through a new CLI release), and prints the release notes of every
   release since the pinned one. Read them: they say what changed for existing projects.
2. `pnpm build && pnpm test && pnpm test:e2e`. A `Template changed: ...` error means the template changed a line
   `generate.ts` rewrites; a marker error means the template added a marker or file type `markers.ts` doesn't know
   (it mirrors the template's `scripts/check-examples.mjs`). A new or renamed example also needs `EXAMPLES` in
   `args.ts`, `EXAMPLE_DIRS` in `generate.ts` and `PACKAGES` in `run.ts`.
3. Open a PR. Its CI rebuilds the bundle from the pinned commit and runs everything again on three operating systems.

## Dependencies and the Lockfile

- Pin exact versions (no `^` or `~`), and pick releases at least 3 days old; pnpm enforces the age.
- Read the `pnpm-lock.yaml` diff before committing. Adding or pinning one dependency should not change unrelated
  versions; if it does, restore the lockfile and make the narrower change.
- To deliberately re-resolve everything, delete `node_modules` (root and packages) as well as the lockfile.
  Otherwise pnpm rebuilds from its hidden copy in `node_modules/.pnpm` and nothing is re-resolved.

## Versioning and Changesets

1. Make changes to packages
2. Run `pnpm changeset` to document changes
3. Select packages that changed and semantic version bump
4. Commit the changeset file
5. On merge to main, Changesets creates a version PR
6. Merge version PR to publish (only if the repository variable `NPM_PUBLISH` is `true`)

The package starts at `0.1.0`; follow [Semantic Versioning](https://semver.org/). Add a changeset for every change that
affects users of the CLI.

## Publishing to npm

**Nothing publishes until `NPM_PUBLISH` is set.**

To publish:

1. Each published package needs a free npm name and a `repository` field
   (`{"type": "git", "url": "git+https://github.com/prosdevlab/create-ts-monorepo-starter.git", "directory": "packages/<name>"}`),
   because npm provenance checks it against the publishing repository
2. Set the repository variable `NPM_PUBLISH` to `true` (Settings → Secrets and variables → Actions → Variables)
3. Add a trusted publisher for the package on npmjs.com (repository, workflow `ci.yml`, environment `npm`): npm checks
   the calling workflow, and `ci.yml` calls `release.yml`
4. Release workflow will publish on next version bump; never add an `NPM_TOKEN` secret

## Troubleshooting

**Tests not found:**

- Tests must match `packages/**/*.{test,spec}.ts` pattern
- Run from root: `pnpm test` (NOT from package directory with turbo)

**`ENOEXEC` or "Failed to switch pnpm to v12":**

- A Volta-managed pnpm 10 can't switch itself to pnpm 12 (pnpm 12 is a native binary placed by an install script). Run `volta install pnpm@12.15.0`, or install pnpm with npm: `npm install -g pnpm@12.15.0`.

**`ERR_PNPM_UNSUPPORTED_ENGINE`:**

- The root `engines.pnpm` (`>=12`) refuses a pnpm older than 12 that doesn't switch itself, such as pnpm 9. Install pnpm 12 with `npm install -g pnpm@12.15.0`.
- If the message names Node.js instead, the system Node is older than 26 (`engines.node`) and pnpm ran on it. Use Node 26 or newer, or a pnpm that switches itself to 12.

**`EBADDEVENGINES` from `npm` or `npx`:**

- npm refuses to run in this repository unless Node.js matches `devEngines.runtime` exactly. Run tools through pnpm
  (`pnpm exec`, `pnpm dlx`), which uses the pinned Node.js.

**A package builds but `dist/` is empty or stale:**

- The build script deletes `dist` and `build` and runs `tsc` without `composite`. Don't re-add `composite` or `incremental`: with them, `tsc` can skip writing output after `build` is deleted.

**`ERR_PNPM_IGNORED_BUILDS`:**

- A new dependency has an install script. Decide in `allowBuilds` (`pnpm-workspace.yaml`): `false` unless the package truly needs its script, and a person approves `true`.

**Build failures:**

- `pnpm build` downloads the pinned template from GitHub, so it needs the network. A tag and commit that don't match
  in `template-version.json` fail the build on purpose.
- Start clean: `pnpm clean && pnpm install && pnpm build`

**`ERR_PNPM_NO_MATURE_MATCHING_VERSION`:**

- A version you asked for, or one a dependency needs, was published less than 3 days ago.
- Choose an older version, or wait until it ages. Never add a `minimumReleaseAgeExclude` entry on your own:
  exceptions are for urgent security fixes, approved by a person (CONTRIBUTING.md "Dependency Updates").
- If the young version is already in the lockfile, re-resolve (see "Dependencies and the Lockfile").

## Security Considerations

- Never commit `.env` files or secrets
- No npm token is stored: publishing uses npm trusted publishing (OIDC), with provenance
- Publishing is off until the repository variable `NPM_PUBLISH` is `true`. Previews (`PKG_PR_NEW`) never run for fork PRs
- CI fails on high or critical advisories (`pnpm audit --audit-level high`); run `pnpm audit` to see every severity.
  GitHub's Dependabot alerts can't read pnpm 12's two-document lockfile, so they miss these dependencies
- Nothing newer than 3 days installs: `minimumReleaseAge` in `pnpm-workspace.yaml` (minutes).
- Agents never add `minimumReleaseAgeExclude` entries. A person may approve one exact version for an urgent security
  fix, with the advisory linked, removed once it is 3 days old (CONTRIBUTING.md "Dependency Updates").
- Dependabot (`.github/dependabot.yml`) proposes updates once they're 3 days old and keeps GitHub Actions pinned to commit
  SHAs. Its `cooldown` must equal pnpm's `minimumReleaseAge`, and so must `days` in `.github/zizmor.yml`. It doesn't update `devEngines.runtime`, `ZIZMOR_VERSION` or
  `@types/node`: those are raised by hand.
- `@types/node` matches the Node major the code runs on (`scripts/types-node.test.ts` checks it): 26.x in the root `package.json`, for the
  tooling on the pinned runtime; 22.x in `packages/cli`, for the oldest `engines.node`. Types for a newer Node let code typecheck
  against APIs its users' Node doesn't have; raise them together.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
