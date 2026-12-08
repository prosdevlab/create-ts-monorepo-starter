import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { generate, listFiles } from './generate.js';
import { gitIdentity, insideGitRepo } from './git.js';
import type { Problem } from './outcome.js';
import { defaultExec, detectPnpm, type Exec, tooOld, type UsablePnpm } from './pnpm.js';
import { GIT_MISSING, GIT_NO_IDENTITY, pnpmMissing, type RunPlan } from './run.js';
import { pnpmSpec, templateDir } from './template.js';
import { targetState } from './workspace.js';

/** What a dry run expects git to do: `init-only` is `no-identity` ahead of time. */
export type GitPlan = 'commit' | 'init-only' | 'inside-repo' | 'no-git' | 'off';

/** What `--dry-run` found: everything the real run would do that a read can tell. */
export interface Planned {
  /** `not-empty` only when the plan replaces it: the real run would move it aside. */
  target: 'missing' | 'empty' | 'not-empty';
  git: GitPlan;
  pnpm: UsablePnpm;
  /** Relative to the target, `/`-separated, sorted. */
  files: string[];
  warnings: Problem[];
}

export interface DryRunDeps {
  exec?: Exec;
  generate?: typeof generate;
  templateDir?: string;
  /** Where the files are generated to be listed: the system temp folder. */
  scratchRoot?: string;
  /** Gets the scratch folder as soon as it exists, so an interrupt handler can remove it. */
  onDir?: (dir: string) => void;
  /** Runs the template copy with a signal an interrupt handler aborts, then waits for. */
  copy?: (work: (signal: AbortSignal) => Promise<void>) => Promise<void>;
}

/**
 * The target's nearest folder that exists. The real run creates the missing ones before its git
 * checks; a command started in a folder that doesn't exist fails as 127, which reads as no git.
 */
function nearestExisting(path: string): string {
  let dir = path;
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

async function gitPlan(plan: RunPlan, exec: Exec): Promise<GitPlan> {
  if (!plan.git) return 'off';
  const parent = nearestExisting(dirname(plan.target));
  if (await insideGitRepo(parent, exec)) return 'inside-repo';
  // 127 is "command not found", as `run`'s `git init` reads it.
  if ((await exec('git', ['--version'], { cwd: parent })).code === 127) return 'no-git';
  // The real run reads the identity inside the new repository, which has no config of its own yet.
  const { name, email } = await gitIdentity(parent, exec);
  return name && email ? 'commit' : 'init-only';
}

/**
 * Predicts `run(plan)` without changing anything next to the target: the same read-only checks, and
 * a failure where the real run would fail before creating anything (a pnpm too old to use). The
 * pnpm switch check isn't run: it can download pnpm. The files are generated in the system temp
 * folder, listed and removed, so the list can't drift from what `generate` writes.
 */
export async function dryRun(plan: RunPlan, deps: DryRunDeps = {}): Promise<Planned> {
  const exec = deps.exec ?? defaultExec;
  const from = deps.templateDir ?? templateDir();
  const state = await targetState(plan.target);
  const spec = pnpmSpec(await readFile(join(from, 'package.json'), 'utf8'));
  const pnpm = await detectPnpm(exec);
  if (pnpm.kind === 'old') throw tooOld(pnpm.version, spec);

  const warnings: Problem[] = [];
  const git = await gitPlan(plan, exec);
  if (git === 'no-git') warnings.push(GIT_MISSING);
  // In the real run's order: git init's warning, then the install's.
  if (pnpm.kind === 'none') warnings.push(pnpmMissing(plan.install, spec.slice('pnpm@'.length)));
  if (git === 'init-only') warnings.push(GIT_NO_IDENTITY);

  const scratch = await mkdtemp(join(deps.scratchRoot ?? tmpdir(), 'ctms-dry-run-'));
  deps.onDir?.(scratch);
  let files: string[];
  try {
    const to = join(scratch, basename(plan.target));
    const copy = deps.copy ?? ((work) => work(new AbortController().signal));
    await copy((signal) =>
      (deps.generate ?? generate)({
        from,
        to,
        folderName: plan.folderName,
        scope: plan.scope,
        holder: plan.holder,
        year: plan.now.getFullYear(),
        keep: plan.keep,
        signal,
      })
    );
    files = (await listFiles(to)).sort();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { target: state, git, pnpm, files, warnings };
}
