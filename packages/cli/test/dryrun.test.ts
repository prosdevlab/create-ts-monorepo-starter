import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dryRun } from '../src/dryrun';
import type { Exec } from '../src/pnpm';
import { GIT_MISSING, GIT_NO_IDENTITY, pnpmMissing, type RunPlan } from '../src/run';
import { templateDir } from '../src/template';

type Reply = { code: number; stdout?: string; stderr?: string };

let root: string;
let scratchRoot: string;
let template: string;
let calls: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctms-dryrun-test-'));
  scratchRoot = join(root, 'scratch');
  mkdirSync(scratchRoot);
  template = join(root, 'template');
  mkdirSync(template);
  writeFileSync(join(template, 'package.json'), '{ "packageManager": "pnpm@12.15.0" }\n');
  calls = [];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** pnpm 10.28.0, outside a repository, git with an identity; `replies` overrides by prefix. */
function fakeExec(replies: Record<string, Reply> = {}): Exec {
  return async (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    calls.push(line);
    const key = Object.keys(replies).find((prefix) => line.startsWith(prefix));
    if (key) return { stdout: '', stderr: '', ...(replies[key] as Reply) };
    if (line === 'pnpm --version') return { code: 0, stdout: '10.28.0\n', stderr: '' };
    if (line.startsWith('git rev-parse')) return { code: 128, stdout: '', stderr: 'not a repo' };
    if (line === 'git config user.name') return { code: 0, stdout: 'Ada\n', stderr: '' };
    if (line === 'git config user.email')
      return { code: 0, stdout: 'ada@example.com\n', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  };
}

const plan = (overrides: Partial<RunPlan> = {}): RunPlan => ({
  target: join(root, 'my-tools'),
  folder: 'my-tools',
  folderName: 'my-tools',
  scope: '@my-tools',
  keep: ['lib', 'cli', 'web'],
  git: true,
  install: true,
  now: new Date(2026, 11, 7),
  holder: 'Ada',
  ...overrides,
});

/** Writes a few files, out of order and nested, as `generate` would. */
const generate: typeof import('../src/generate').generate = async ({ to }) => {
  await mkdir(join(to, 'packages', 'lib'), { recursive: true });
  await writeFile(join(to, 'z.txt'), '');
  await writeFile(join(to, 'packages', 'lib', 'index.ts'), '');
  await writeFile(join(to, 'a.txt'), '');
};

const deps = (exec: Exec = fakeExec()) => ({ exec, generate, templateDir: template, scratchRoot });

describe('dryRun', () => {
  it('predicts the run and changes nothing next to the target', async () => {
    const planned = await dryRun(plan(), deps());
    expect(planned).toEqual({
      target: 'missing',
      git: 'commit',
      pnpm: { kind: 'ok', version: '10.28.0' },
      files: ['a.txt', 'packages/lib/index.ts', 'z.txt'],
      warnings: [],
    });
    expect(readdirSync(root).sort()).toEqual(['scratch', 'template']);
    expect(readdirSync(scratchRoot)).toEqual([]);
  });

  it('never runs the pnpm switch check, git init or the install', async () => {
    await dryRun(plan(), deps());
    expect(calls).toEqual([
      'pnpm --version',
      'git rev-parse --is-inside-work-tree',
      'git --version',
      'git config user.name',
      'git config user.email',
    ]);
  });

  it('reports a non-empty target as the real run would find it', async () => {
    const target = join(root, 'my-tools');
    mkdirSync(target);
    writeFileSync(join(target, 'mine.txt'), 'keep me');
    const planned = await dryRun(plan({ replace: true }), deps());
    expect(planned.target).toBe('not-empty');
    expect(readdirSync(target)).toEqual(['mine.txt']);
  });

  it('reports an empty target', async () => {
    mkdirSync(join(root, 'my-tools'));
    expect((await dryRun(plan(), deps())).target).toBe('empty');
  });

  it('fails as the real run would for a pnpm too old to use, before generating', async () => {
    const exec = fakeExec({ 'pnpm --version': { code: 0, stdout: '9.15.0\n' } });
    await expect(dryRun(plan(), deps(exec))).rejects.toMatchObject({ code: 'pnpm-too-old' });
    expect(readdirSync(scratchRoot)).toEqual([]);
  });

  it("warns as the real run would when there's no pnpm", async () => {
    const exec = fakeExec({ 'pnpm --version': { code: 127 } });
    const planned = await dryRun(plan({ install: false }), deps(exec));
    expect(planned.pnpm).toEqual({ kind: 'none' });
    expect(planned.warnings).toEqual([pnpmMissing(false, '12.15.0')]);
  });

  it.each([
    ['off', { git: false }, {}, []],
    ['inside-repo', {}, { 'git rev-parse': { code: 0, stdout: 'true\n' } }, []],
    ['no-git', {}, { 'git --version': { code: 127 } }, [GIT_MISSING]],
    ['init-only', {}, { 'git config user.email': { code: 1 } }, [GIT_NO_IDENTITY]],
  ] as const)('predicts git: %s', async (git, overrides, replies, warnings) => {
    const planned = await dryRun(plan(overrides), deps(fakeExec(replies)));
    expect(planned.git).toBe(git);
    expect(planned.warnings).toEqual(warnings);
  });

  it("runs git from the nearest folder that exists, as the real run's parent will", async () => {
    const cwds: string[] = [];
    const base = fakeExec();
    const exec: Exec = async (cmd, args, opts) => {
      if (cmd === 'git') cwds.push(opts.cwd);
      if (!existsSync(opts.cwd)) return { code: 127, stdout: '', stderr: 'spawn ENOENT' };
      return base(cmd, args, opts);
    };
    const planned = await dryRun(
      plan({ target: join(root, 'apps', 'new', 'my-tools') }),
      deps(exec)
    );
    expect(planned.git).toBe('commit');
    expect(planned.warnings).toEqual([]);
    expect(new Set(cwds)).toEqual(new Set([root]));
    expect(existsSync(join(root, 'apps'))).toBe(false);
  });

  it("orders the warnings as the real run shows them: git's, then the install's", async () => {
    const exec = fakeExec({ 'pnpm --version': { code: 127 }, 'git --version': { code: 127 } });
    const planned = await dryRun(plan(), deps(exec));
    expect(planned.warnings.map((w) => w.code)).toEqual(['git-missing', 'pnpm-missing']);
  });

  it('removes its scratch folder when generating fails, and reports it first', async () => {
    const dirs: string[] = [];
    const failing = async () => {
      throw new Error('Template changed: README.md');
    };
    await expect(
      dryRun(plan(), { ...deps(), generate: failing, onDir: (dir) => dirs.push(dir) })
    ).rejects.toThrow('Template changed');
    expect(dirs).toHaveLength(1);
    expect(existsSync(dirs[0] as string)).toBe(false);
  });
});

// This copies the whole bundled template: about a second on a Windows runner.
describe('dryRun with the bundled template', { timeout: 30_000 }, () => {
  it('lists the files generate writes: sorted, relative, with /', async () => {
    const planned = await dryRun(plan({ keep: ['lib'] }), {
      exec: fakeExec(),
      templateDir: templateDir(),
      scratchRoot,
    });
    const { files } = planned;
    expect(files).toEqual([...files].sort());
    expect(files).toContain('package.json');
    expect(files).toContain('.gitignore');
    expect(files).not.toContain('_gitignore');
    expect(files.some((f) => f.startsWith('packages/lib/'))).toBe(true);
    expect(files.some((f) => f.startsWith('packages/web/'))).toBe(false);
    expect(files.some((f) => f.includes('check-examples'))).toBe(false);
    expect(files.every((f) => !f.includes('\\') && !f.startsWith('/'))).toBe(true);
    expect(readdirSync(scratchRoot)).toEqual([]);
  });
});
