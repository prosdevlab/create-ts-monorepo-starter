import { rmdirSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { EXAMPLES, type Example, type Options, splitExamples } from './args.js';
import { generate } from './generate.js';
import { initAndCommit, insideGitRepo } from './git.js';
import { assertLockfileSubset } from './lockfile.js';
import { defaultScope, NameError, normalizeScope, packageNameFromFolder } from './names.js';
import {
  CliError,
  coded,
  type Details,
  type ErrorCode,
  exitCode,
  type Fix,
  type Left,
  type Outcome,
  type Problem,
} from './outcome.js';
import {
  checkSwitch,
  defaultExec,
  detectPnpm,
  type Exec,
  hasLiveChildren,
  installCommand,
  stopChildren,
  tooOld,
  type UsablePnpm,
} from './pnpm.js';
import { redact } from './redact.js';
import { failureFrom, renderText } from './report.js';
import { cliVersion, pnpmSpec, templateDir, templateLabel } from './template.js';
import { CANCELLED, type Ui } from './ui.js';
import {
  backUp,
  backupPath,
  holdsCwd,
  type InterruptDeps,
  type InterruptOutcome,
  moveIntoPlace,
  onInterrupt,
  type Probe,
  probePath,
  targetState,
  tempPath,
} from './workspace.js';

export interface RunPlan {
  target: string;
  /** The folder as given. */
  folder?: string;
  folderName: string;
  scope: string;
  keep: Example[];
  git: boolean;
  install: boolean;
  now: Date;
  holder: string;
  /** Move a non-empty target aside (`--force`, or Yes to the prompt) just before the final move. */
  replace?: boolean;
}

/** `failed`: git init or the first commit failed and was reported with `ui.warn`. */
type GitOutcome = 'committed' | 'no-identity' | 'no-git' | 'inside-repo' | 'off' | 'failed';

export interface RunResult {
  pnpm: UsablePnpm;
  installed: boolean;
  git: GitOutcome;
  packages: string[];
  /** How long the install took; 0 with `--no-install` (the lockfile update isn't counted). */
  seconds: number;
  /** What `run()` warned about, in order; each was also shown with `ui.warn`. */
  warnings: Problem[];
  /** Where a replaced target was moved. */
  backup?: string;
}

export interface RunDeps {
  exec?: Exec;
  generate?: typeof generate;
  templateDir?: string;
  moveIntoPlace?: typeof moveIntoPlace;
  backUp?: typeof backUp;
  rm?: typeof rm;
  onInterrupt?: typeof onInterrupt;
  /** Passed to `onInterrupt` (stop, remove, on, ...); `run` sets `onStart`, `exit` and `scratch`. */
  interruptDeps?: InterruptDeps;
  /** The folder the user's shell stands in; a backup never renames it. */
  cwd?: string;
  /** How long a Ctrl-C waits for the template copy to stop, in milliseconds: 5000. */
  copyTimeout?: number;
  /** Milliseconds, for timing the install: `performance.now`. */
  clock?: () => number;
  /** A synchronous read of one path; `leftBehind` reads the disk through it. */
  probe?: (path: string) => Probe;
  /** Called with the interrupted outcome `report` printed, before the process exits. */
  onOutcome?: (outcome: Outcome) => void;
  /**
   * Prints the interrupted outcome before the process exits, and returns what it printed. `main`
   * passes its own, which adds the retry; the default prints the text.
   */
  report?: (outcome: Outcome) => Outcome;
}

/** A failure with the output lines that explain it. */
class RunError extends CliError {
  constructor(code: ErrorCode, message: string, lines: string[] = [], details: Details = {}) {
    super(code, message, lines, details);
    this.name = 'RunError';
  }
}

const PACKAGES: Record<Example, string[]> = { lib: ['lib', 'shared'], cli: ['cli'], web: ['web'] };

/** The package names the kept examples bring, in `EXAMPLES` order. */
function packageNames(scope: string, keep: readonly Example[]): string[] {
  return splitExamples(keep).kept.flatMap((example) =>
    PACKAGES[example].map((p) => `${scope}/${p}`)
  );
}

/** The detail of the `Created` step: the packages of the kept examples, and the examples removed. */
export function createdDetail(scope: string, keep: readonly Example[]): string {
  const { removed } = splitExamples(keep);
  const packages = packageNames(scope, keep);
  const gone = removed.length > 0 ? `; ${removed.join(', ')} removed` : '';
  return `${packages.length > 0 ? packages.join(', ') : 'no packages'}${gone}`;
}

const TAIL_LINES = 20;

/** No pnpm: the install uses a temporary one through npm exec. A dry run predicts the same warning. */
export function pnpmMissing(install: boolean, pin: string): Problem {
  const doing = install ? 'Installing' : 'Updating the lockfile';
  return {
    code: 'pnpm-missing',
    title: "pnpm isn't installed",
    lines: [`${doing} with a temporary pnpm ${pin} instead (npm exec).`],
    fixes: [{ argv: ['npm', 'install', '-g', 'pnpm'], scope: 'user' }],
  };
}

export const GIT_MISSING: Problem = {
  code: 'git-missing',
  title: "git isn't installed",
  lines: ['The project has no git repository.'],
  fixes: [],
};

export const GIT_NO_IDENTITY: Problem = {
  code: 'git-no-identity',
  title: 'Initialized git without a commit',
  lines: ['git has no user.name or user.email, so the files are staged but not committed.'],
  fixes: [],
};

export function planFromOptions(
  o: Options,
  cwd: string,
  now: Date,
  holder: string | undefined
): RunPlan {
  if (o.folder === undefined) {
    throw new NameError('Pass a folder name, for example: create-ts-monorepo-starter my-tools');
  }
  let scope = defaultScope(o.folder, cwd);
  if (o.scope !== undefined) {
    const normalized = normalizeScope(o.scope);
    if (!normalized.ok) throw new NameError(normalized.message);
    scope = normalized.scope;
  }
  return {
    target: resolve(cwd, o.folder),
    folder: o.folder,
    folderName: packageNameFromFolder(o.folder, cwd),
    scope,
    keep: o.examples ?? [...EXAMPLES],
    git: o.git,
    install: o.install,
    now,
    holder: holder ?? '[YOUR NAME]',
  };
}

/** The last lines of a command's output, credentials removed. */
function lastLines(output: { stdout: string; stderr: string }): string[] {
  const lines = `${output.stdout}\n${output.stderr}`.split(/\r?\n/).filter((l) => l.trim());
  return lines.slice(-TAIL_LINES).map(redact);
}

type Phase =
  | { at: 'working' }
  | { at: 'moved'; backup?: string }
  | { at: 'backing-up'; inPlace: boolean; backup?: string }
  | { at: 'backed-up'; backup: string }
  | { at: 'moving'; backup?: string };

/** What a failure or a Ctrl-C says about a temporary folder it couldn't delete. */
const leftoverLine = (temp: string) =>
  `Couldn't delete the temporary folder ${temp}: delete it yourself.`;

/** What a failure or a Ctrl-C says about a pnpm it couldn't stop: "in it" only after the leftover line. */
const runningLine = (folderLeft: boolean) =>
  folderLeft ? 'pnpm may still be running in it.' : 'pnpm may still be running.';

/**
 * The outcome of a failed run: the failure, with what it left. A folder the run couldn't delete, and a
 * pnpm a Ctrl-C couldn't stop, get a line too. `execute` and the interrupt handler both build it here.
 */
export function failedOutcome(error: unknown, left?: Left): Outcome & { ok: false } {
  const failure = failureFrom(error);
  if (left?.temp) failure.lines = [...failure.lines, leftoverLine(left.temp)];
  if (left?.running) failure.lines = [...failure.lines, runningLine(left.temp !== undefined)];
  return { ok: false, error: failure, ...(left && { left }) };
}

/** The line a Ctrl-C prints: "nothing was written" holds only until the backup starts. */
function cancelMessage(
  phase: Phase,
  plan: RunPlan,
  temp: string,
  outcome: InterruptOutcome
): [string, string[]] {
  const { target } = plan;
  const leftover = [
    ...(outcome.removed ? [] : [leftoverLine(temp)]),
    ...(outcome.stopped ? [] : [runningLine(!outcome.removed)]),
  ];
  switch (phase.at) {
    case 'working':
      return outcome.removed ? [CANCELLED, leftover] : ['Cancelled.', leftover];
    case 'backing-up': {
      const backup = basename(phase.backup ?? backupPath(target, plan.now));
      const where = phase.inPlace
        ? `Your files are in ${target}, in ${backup} beside it, or split between the two.`
        : `Your files are in ${target}, or in ${backup} beside it.`;
      return [`Cancelled. ${where}`, leftover];
    }
    case 'backed-up':
      return [`Cancelled. Your files are in ${phase.backup}.`, leftover];
    case 'moving': {
      const partial = `The new project in ${target} may be incomplete.`;
      if (phase.backup)
        return [`Cancelled. Your files are in ${phase.backup}.`, [partial, ...leftover]];
      return ['Cancelled while moving the project into place.', [partial, ...leftover]];
    }
    case 'moved':
      return [`Cancelled after the project was created in ${target}.`, leftover];
  }
}

type State = 'missing' | 'empty' | 'not-empty';

/**
 * What the run left behind, from the phase it was in and a synchronous read of the disk. Before
 * `onPath` has fired the phase has no backup path, so no backup is claimed.
 */
export function leftBehind(
  phase: Phase,
  before: State | undefined,
  read: (path: string) => Probe,
  target: string
): Left {
  const unknown = (backup?: string): Left => {
    const found = backup && read(backup) === 'not-empty' ? backup : undefined;
    return { target: 'unknown', ...(found && { backup: found }) };
  };
  if (phase.at === 'working') {
    if (before === undefined) return { target: 'unknown' };
    return { target: before === 'not-empty' ? 'unchanged' : before };
  }
  if (phase.at === 'moved')
    return { target: 'complete', ...(phase.backup && { backup: phase.backup }) };
  const backup = phase.backup;
  if (phase.at === 'backing-up' && !backup) return { target: 'unchanged' };
  const now = read(target);
  if (now === 'unreadable') return unknown(backup);
  if (phase.at === 'moving') {
    // backUp has returned, so the files are there unless the disk says the folder is gone or empty.
    const kept = backup ? read(backup) : 'missing';
    const where = backup && kept !== 'missing' && kept !== 'empty' ? { backup } : {};
    if (now === 'missing' || now === 'empty') return { target: now, ...where };
    if (before === undefined) return { target: 'unknown', ...where };
    if (before === 'missing' || before === 'empty' || backup)
      return { target: 'partial', ...where };
    return { target: 'unchanged' };
  }
  const moved = read(backup as string);
  if (moved === 'unreadable') return unknown(backup);
  if (now === 'not-empty') {
    return moved === 'not-empty' ? { target: 'split', backup } : { target: 'unchanged' };
  }
  return moved === 'not-empty' ? { target: now, backup } : unknown();
}

const recorded = new WeakMap<object, Left>();

/** The `left` that `run()` recorded for an error it threw, if any. */
export function leftOf(error: unknown): Left | undefined {
  return typeof error === 'object' && error !== null ? recorded.get(error) : undefined;
}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';

/** Resolves when `work` settles, either way, or after `ms`, whichever comes first. */
export function settled(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((done) => {
    timer = setTimeout(done, ms);
  });
  return Promise.race([work.then(noop, noop), late]).finally(() => clearTimeout(timer));
}

const noop = () => undefined;

/** Generates, installs and commits in a temporary folder, then moves it to `plan.target`. */
export async function run(plan: RunPlan, ui: Ui, deps: RunDeps = {}): Promise<RunResult> {
  const baseExec = deps.exec ?? defaultExec;
  // Once a signal arrives, the interrupt handler owns the exit: commands it stops never return.
  let interrupted = false;
  const never = new Promise<never>(() => undefined);
  const exec: Exec = async (cmd, args, opts) => {
    if (interrupted) return never;
    const result = await baseExec(cmd, args, opts);
    return interrupted ? never : result;
  };
  const from = deps.templateDir ?? templateDir();
  const parent = dirname(plan.target);
  const name = basename(plan.target);
  const temp = tempPath(plan.target);
  // What a Ctrl-C has to report changes once the user's folder is moved aside or ours moves in.
  let phase: Phase = { at: 'working' };
  let before: State | undefined;
  const probe = deps.probe ?? probePath;
  const warnings: Problem[] = [];
  /** Shows a warning and records it for the result. Lines can quote git or pnpm, so they're redacted. */
  const warn = (code: string, title: string, lines: string[], fixes: Fix[] = []) => {
    const shown = lines.map(redact);
    warnings.push({ code, title, lines: shown, fixes });
    ui.warn(title, shown);
  };
  const warnWith = (problem: Problem) =>
    warn(problem.code, problem.title, problem.lines, problem.fixes);
  // `checkSwitch`'s folder: an interrupt while pnpm switches leaves it for the handler to remove.
  const scratch: string[] = [];
  // Set when the run has failed and is cleaning up: a Ctrl-C then reports this failure, not `interrupted`.
  let failing: { error: unknown } | undefined;
  // The template copy while it runs. A Ctrl-C stops it and waits, so no file call it already started
  // can recreate the temporary folder after the handler removed it.
  const copy = new AbortController();
  let copying: Promise<void> | undefined;
  const children = deps.interruptDeps?.live ?? hasLiveChildren;
  const stopAll = deps.interruptDeps?.stop ?? (() => stopChildren({ timeout: 5000 }));
  const unregister = (deps.onInterrupt ?? onInterrupt)(temp, {
    ...deps.interruptDeps,
    live: () => copying !== undefined || children(),
    // `stopped` is about pnpm and its children: `left.running` says whether they may still run.
    stop: async () => {
      copy.abort();
      // Settled, not all: a stop that throws must still wait for the copy, and counts as not stopped.
      const [stopped] = await Promise.allSettled([
        children() ? stopAll() : true,
        copying && settled(copying, deps.copyTimeout ?? 5000),
      ]);
      return stopped.status === 'fulfilled' && stopped.value;
    },
    scratch: () => scratch,
    onStart: () => {
      interrupted = true;
    },
    exit: (code, outcome) => {
      let status = code;
      try {
        ui.stop();
        const facts = {
          ...(outcome.removed ? {} : { temp }),
          ...(outcome.stopped ? {} : { running: true as const }),
        };
        let left: Left;
        try {
          left = { ...leftBehind(phase, before, probe, plan.target), ...facts };
          // Once the backup path is picked, a rename to it may still be in flight: a folder that
          // reads as untouched may not stay that way, so it can't be called unchanged (or retried).
          // A failed backup has settled every rename before it threw, so the disk read stands.
          if (
            !failing &&
            phase.at === 'backing-up' &&
            phase.backup &&
            left.target === 'unchanged'
          ) {
            left = { ...left, target: 'unknown' };
          }
        } catch {
          left = { target: 'unknown', ...facts };
        }
        let ending: Outcome;
        if (failing) {
          ending = failedOutcome(failing.error, left);
          // A failure keeps its own exit code: the Ctrl-C only cut its cleanup short.
          status = exitCode(ending);
        } else {
          const [title, lines] = cancelMessage(phase, plan, temp, outcome);
          ending = { ok: false, error: { code: 'interrupted', title, lines, fixes: [] }, left };
        }
        let reported: Outcome = ending;
        try {
          if (deps.report) reported = deps.report(ending);
          else renderText(ending, ui);
        } catch {}
        try {
          deps.onOutcome?.(reported);
        } catch {}
        // Only an empty folder this run created: rmdir can't remove one with files in it.
        try {
          if (phase.at === 'backing-up' && phase.inPlace && phase.backup) {
            if (probe(phase.backup) === 'empty') rmdirSync(phase.backup);
          }
        } catch {}
      } finally {
        process.exit(status);
      }
    },
  });
  try {
    before = await targetState(plan.target).catch(() => undefined);
    // pnpm first: a pnpm that can't switch to the template's version stops the run before any file.
    const spec = pnpmSpec(await readFile(join(from, 'package.json'), 'utf8'));
    const pin = spec.slice('pnpm@'.length);
    const pnpm = await detectPnpm(exec);
    if (pnpm.kind === 'old') throw tooOld(pnpm.version, spec);
    if (pnpm.kind === 'ok') {
      await checkSwitch(spec, pnpm.version, exec, undefined, undefined, (dir) => scratch.push(dir));
    }

    copying = (deps.generate ?? generate)({
      from,
      to: temp,
      folderName: plan.folderName,
      scope: plan.scope,
      holder: plan.holder,
      year: plan.now.getFullYear(),
      keep: plan.keep,
      signal: copy.signal,
    });
    try {
      await copying;
    } finally {
      copying = undefined;
    }
    // A signal during the copy's last file call lets it finish: the handler owns the exit from here.
    if (interrupted) await never;
    ui.step(`Created ${name}`, createdDetail(plan.scope, plan.keep));

    // git init comes before the install, whose `prepare` script installs the git hooks.
    let git: GitOutcome | 'ready' = 'off';
    if (plan.git) {
      if (await insideGitRepo(parent, exec)) {
        git = 'inside-repo';
        ui.step('Skipped git: the folder is inside a git repository');
      } else {
        const init = await exec('git', ['init', '-q', '-b', 'main'], { cwd: temp });
        if (init.code === 0) git = 'ready';
        else if (init.code === 127) {
          git = 'no-git';
          warnWith(GIT_MISSING);
        } else {
          git = 'failed';
          warn('git-failed', "Couldn't initialize git", [(init.stderr || init.stdout).trim()]);
        }
      }
    }

    const command = installCommand(pnpm, temp, !plan.install);
    const what = plan.install ? 'install dependencies' : 'update the lockfile';
    if (pnpm.kind === 'none') warnWith(pnpmMissing(plan.install, pin));
    const using = pnpm.kind === 'ok' ? ` with pnpm ${pin}` : '';
    const clock = deps.clock ?? (() => performance.now());
    const started = clock();
    ui.start(plan.install ? `Installing dependencies${using}` : 'Updating the lockfile');
    let output: Awaited<ReturnType<Exec>>;
    try {
      output = await exec(command.cmd, command.args, { cwd: command.cwd });
    } finally {
      ui.stop();
    }
    const seconds = Math.round((clock() - started) / 1000);
    if (output.code !== 0) {
      const tail = lastLines(output);
      throw new RunError(
        'install-failed',
        `Couldn't ${what} (pnpm exited with ${output.code})`,
        tail,
        { output: tail }
      );
    }
    const installed = plan.install;
    ui.step(plan.install ? `Installed dependencies${using} (${seconds}s)` : 'Updated the lockfile');

    assertLockfileSubset(
      await readFile(join(from, 'pnpm-lock.yaml'), 'utf8'),
      await readFile(join(temp, 'pnpm-lock.yaml'), 'utf8')
    );

    let outcome: GitOutcome = git === 'ready' ? 'failed' : git;
    if (git === 'ready') {
      const message = `chore: initial commit from create-ts-monorepo-starter ${cliVersion()} (template ${templateLabel()})`;
      try {
        outcome = await initAndCommit(temp, message, exec);
      } catch (error) {
        // The files are generated and correct, so a failed commit only warns.
        outcome = 'failed';
        warn('commit-failed', "Couldn't make the first commit", [
          firstLine(error),
          'The repository is initialized: commit the files yourself.',
        ]);
      }
      if (outcome === 'committed') ui.step('Initialized git with a first commit');
      if (outcome === 'no-identity') warnWith(GIT_NO_IDENTITY);
    }

    let backup: string | undefined;
    if (plan.replace && (await targetState(plan.target)) === 'not-empty') {
      const cwd = deps.cwd ?? process.cwd();
      const inPlace = await holdsCwd(plan.target, cwd);
      phase = { at: 'backing-up', inPlace, backup: undefined };
      const onPath = (path: string) => {
        phase = { at: 'backing-up', inPlace, backup: path };
      };
      try {
        backup = await (deps.backUp ?? backUp)(plan.target, plan.now, { cwd, onPath });
      } catch (error) {
        throw coded('backup-failed', error);
      }
      phase = { at: 'backed-up', backup };
      ui.step(`Moved the old ${name} to ${basename(backup)}`);
    }
    try {
      phase = { at: 'moving', ...(backup && { backup }) };
      await (deps.moveIntoPlace ?? moveIntoPlace)(temp, plan.target);
      phase = { at: 'moved', ...(backup && { backup }) };
    } catch (error) {
      if (!backup) throw coded('move-failed', error);
      throw new RunError(
        'move-failed',
        `Couldn't move the project into place: ${firstLine(error)}`,
        [`The old files are in ${backup}.`]
      );
    }
    return {
      pnpm,
      installed,
      git: outcome,
      packages: packageNames(plan.scope, plan.keep),
      seconds: plan.install ? seconds : 0,
      warnings,
      ...(backup && { backup }),
    };
  } catch (error) {
    // After a signal the handler owns the exit, and an error here (the stopped copy's) isn't a
    // failure. Waiting forever keeps the handler registered: `finally` would unregister it.
    if (interrupted) await never;
    failing = { error };
    let left: Left;
    try {
      left = leftBehind(phase, before, probe, plan.target);
    } catch {
      left = { target: 'unknown' };
    }
    try {
      await (deps.rm ?? rm)(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // The run's own error is the one to show; `left.temp` says what stayed behind.
    }
    // A signal during the removal reports this failure from the handler, which owns the exit.
    if (interrupted) await never;
    try {
      if (probe(temp) !== 'missing') left = { ...left, temp };
    } catch {
      left = { ...left, temp };
    }
    if (typeof error === 'object' && error !== null) recorded.set(error, left);
    throw error;
  } finally {
    unregister();
  }
}
