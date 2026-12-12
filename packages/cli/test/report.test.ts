import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Planned } from '../src/dryrun';
import type { Outcome } from '../src/outcome';
import { tooOld } from '../src/pnpm';
import { failureFrom, plannedDetail, renderText, usageFailure } from '../src/report';
import { cliVersion, pnpmSpec } from '../src/template';
import { CancelledError, shellQuote, type Ui } from '../src/ui';

afterEach(() => vi.restoreAllMocks());

const recording = () => {
  const calls: string[] = [];
  const ui: Ui = {
    intro: () => calls.push('intro'),
    step: (done) => calls.push(`step: ${done}`),
    start: () => calls.push('start'),
    stop: () => calls.push('stop'),
    warn: (title, lines) => calls.push(`warn: ${[title, ...lines].join(' | ')}`),
    fail: (title, lines) => calls.push(`fail: ${[title, ...lines].join(' | ')}`),
    outro: () => calls.push('outro'),
  };
  return { calls, ui };
};

describe('failureFrom', () => {
  it('uses the title and lines of a CLI error, with its code', () => {
    expect(failureFrom(tooOld('9.0.0', 'pnpm@12.15.0'))).toMatchObject({
      code: 'pnpm-too-old',
      title: 'pnpm 9.0.0 is too old for this project',
    });
  });

  it('gives an error with an empty message a title', () => {
    expect(failureFrom(new Error(''))).toMatchObject({ title: 'Something went wrong', lines: [] });
  });

  it('splits any other message, the first line as the title', () => {
    expect(failureFrom(new Error('a\nb\nc'))).toEqual({
      code: 'unexpected',
      title: 'a',
      lines: ['b', 'c'],
      fixes: [],
    });
    expect(failureFrom('text')).toMatchObject({ title: 'text', lines: [] });
  });

  it('prints a cancelled prompt as the cancelled message', () => {
    expect(failureFrom(new CancelledError('anything'))).toMatchObject({
      code: 'cancelled',
      title: 'Cancelled. Nothing was written.',
    });
  });
});

describe('renderText', () => {
  it('writes a usage error as one stderr line and shows nothing else', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { calls, ui } = recording();
    renderText(usageFailure('bad flag'), ui);
    expect(write).toHaveBeenCalledWith('bad flag\n');
    expect(calls).toEqual([]);
  });

  it('shows any other failure with ui.fail', () => {
    const { calls, ui } = recording();
    renderText({ ok: false, error: failureFrom(new Error('x\ny')) }, ui);
    expect(calls).toEqual(['fail: x | y']);
  });

  it('ends a failed install or an interrupt with the retry, quoting only what needs it', () => {
    const retry = {
      argv: ['-y', '--scope', '@a', '--examples', 'lib,cli', '--', 'my tools'],
      cwd: '/w',
    };
    for (const code of ['install-failed', 'interrupted'] as const) {
      const { calls, ui } = recording();
      renderText(
        { ok: false, error: { code, title: 'T', lines: ['l'], fixes: [] }, retry },
        ui,
        'linux'
      );
      expect(calls).toEqual([
        `fail: T | l | Retry: npm exec --yes create-ts-monorepo-starter@${cliVersion()} -- -y --scope @a --examples lib,cli -- ${shellQuote('/w/my tools', 'linux')}`,
      ]);
    }
  });

  it('quotes the arguments a shell would expand: % for cmd, = for zsh', () => {
    const failed = (folder: string, platform: NodeJS.Platform) => {
      const { calls, ui } = recording();
      const cwd = platform === 'win32' ? 'C:\\w' : '/w';
      const retry = { argv: ['-y', '--force', '--', folder], cwd };
      const error = { code: 'install-failed' as const, title: 'T', lines: [], fixes: [] };
      renderText({ ok: false, error, retry }, ui, platform);
      return calls[0] ?? '';
    };
    expect(failed('/=node', 'darwin')).toMatch(/ -- '\/=node'$/);
    expect(failed('%HOME%', 'linux')).toMatch(/ -- '\/w\/%HOME%'$/);
    expect(failed('a=b', 'linux')).toMatch(/ -- '\/w\/a=b'$/);
    // cmd expands %VAR% and !VAR! even inside double quotes, a " ends the quotes and a control
    // character the line, so Windows gets no line at all.
    expect(failed('%USERPROFILE%', 'win32')).toBe('fail: T');
    expect(failed('wow!', 'win32')).toBe('fail: T');
    expect(failed('x" & calc & "y', 'win32')).toBe('fail: T');
    expect(failed('a\nb', 'win32')).toBe('fail: T');
    expect(failed('my tools', 'win32')).toMatch(/ -- "C:\\w\\my tools"$/);
    // A trailing \ would escape the closing quote: `"my tools\"` reads back as `my tools"`.
    expect(failed('my tools\\', 'win32')).toMatch(/ -- "C:\\w\\my tools"$/);
  });

  it("on Windows, gives no line when the folder it was run in is what cmd can't quote", () => {
    const failed = (cwd: string, folder = 'my-tools') => {
      const { calls, ui } = recording();
      const retry = { argv: ['-y', '--force', '--', folder], cwd };
      const error = { code: 'install-failed' as const, title: 'T', lines: [], fixes: [] };
      renderText({ ok: false, error, retry }, ui, 'win32');
      return calls[0] ?? '';
    };
    expect(failed('C:\\a%b')).toBe('fail: T');
    expect(failed('C:\\wow!')).toBe('fail: T');
    // A share root keeps its trailing \, which would escape the closing quote.
    expect(failed('\\\\srv\\my share\\', '.')).toBe('fail: T');
    expect(failed('C:\\work')).toMatch(/ -- C:\\work\\my-tools$/);
  });

  it('names the folder in full, so a line pasted in another folder retries the same one', () => {
    const { calls, ui } = recording();
    const retry = { argv: ['-y', '--force', '--', '../app'], cwd: '/home/ada/a' };
    const error = { code: 'install-failed' as const, title: 'T', lines: [], fixes: [] };
    renderText({ ok: false, error, retry }, ui, 'linux');
    expect(calls[0]).toMatch(/ -- -y --force -- \/home\/ada\/app$/);
  });

  it('adds no retry line without a retry, or for the pnpm failures that already say how', () => {
    const retry = { argv: ['-y', '--', 'x'], cwd: '/w' };
    const none = recording();
    renderText(
      { ok: false, error: { code: 'install-failed', title: 'T', lines: [], fixes: [] } },
      none.ui
    );
    expect(none.calls).toEqual(['fail: T']);
    for (const code of ['pnpm-too-old', 'pnpm-switch-failed'] as const) {
      const { calls, ui } = recording();
      renderText({ ok: false, error: { code, title: 'T', lines: [], fixes: [] }, retry }, ui);
      expect(calls).toEqual(['fail: T']);
    }
  });

  it('shows --check results', () => {
    const version = pnpmSpec().slice('pnpm@'.length);
    const ready = recording();
    renderText(
      { ok: true, kind: 'checked', pnpm: { kind: 'ok', version: '10.28.0' }, warnings: [] },
      ready.ui
    );
    expect(ready.calls).toEqual([
      `step: Ready: pnpm 10.28.0 switches to pnpm ${version} for this project`,
    ]);
    const none = recording();
    const warning = {
      code: 'pnpm-missing',
      title: "pnpm isn't installed",
      lines: ['a', 'b'],
      fixes: [],
    };
    renderText({ ok: true, kind: 'checked', pnpm: { kind: 'none' }, warnings: [warning] }, none.ui);
    expect(none.calls).toEqual(["warn: pnpm isn't installed | a | b"]);
  });

  describe('a dry run', () => {
    const version = pnpmSpec().slice('pnpm@'.length);
    const target = resolve('/work/my-tools');
    const plan = {
      target,
      folder: 'my-tools',
      folderName: 'my-tools',
      scope: '@my-tools',
      keep: ['lib' as const],
      git: true,
      install: true,
      now: new Date(2026, 11, 7, 9, 5, 0),
      holder: 'Ada',
    };
    const planned = (overrides: Partial<Planned> = {}, planOverrides = {}): Outcome => {
      const p: Planned = {
        target: 'missing',
        git: 'commit',
        pnpm: { kind: 'ok', version: '10.28.0' },
        files: ['a', 'b', 'c'],
        warnings: [],
        ...overrides,
      };
      return {
        ok: true,
        kind: 'planned',
        plan: { ...plan, ...planOverrides },
        planned: p,
        warnings: p.warnings,
      };
    };

    it('says what the real run would do, and that nothing was created', () => {
      const { calls, ui } = recording();
      renderText(planned(), ui);
      expect(calls).toEqual([
        `step: Would create ${target}`,
        'step: Would initialize git with a first commit',
        `step: Would install dependencies with pnpm ${version}`,
        'step: Would write 3 files',
        `step: Not checked: whether pnpm 10.28.0 can switch to pnpm ${version}`,
        'step: Dry run: nothing was created',
      ]);
    });

    it("words a missing git identity ahead of time, not as the real run's warning", () => {
      const { calls, ui } = recording();
      const warning = {
        code: 'git-no-identity',
        title: 'Initialized git without a commit',
        lines: [],
        fixes: [],
      };
      renderText(planned({ git: 'init-only', warnings: [warning] }), ui);
      expect(calls).toContain(
        'step: Would initialize git without a commit: git has no user.name or user.email'
      );
      expect(calls.join('\n')).not.toContain('Initialized git');
    });

    it('names the backup, shows the warnings, and skips the switch line without pnpm', () => {
      const { calls, ui } = recording();
      const warning = {
        code: 'pnpm-missing',
        title: "pnpm isn't installed",
        lines: ['l'],
        fixes: [],
      };
      renderText(
        planned(
          { target: 'not-empty', git: 'off', pnpm: { kind: 'none' }, warnings: [warning] },
          { git: false, install: false, replace: true }
        ),
        ui
      );
      expect(calls).toEqual([
        "warn: pnpm isn't installed | l",
        `step: Would create ${target}`,
        'step: Would move the existing folder aside to my-tools.backup-<date>-<time>',
        'step: Would update the lockfile through npm exec',
        'step: Would write 3 files',
        'step: Dry run: nothing was created',
      ]);
    });
  });

  it('closes a created project with the outro', () => {
    const { calls, ui } = recording();
    const outcome = {
      ok: true,
      kind: 'created',
      plan: {},
      result: {},
      warnings: [],
      left: { target: 'complete' },
    } as unknown as Outcome;
    renderText(outcome, ui);
    expect(calls).toEqual(['outro']);
  });
});

describe('plannedDetail', () => {
  it('names the scope, the kept examples and the removed ones', () => {
    expect(plannedDetail('@acme', ['lib', 'cli', 'web'])).toBe('@acme: lib, cli, web');
    expect(plannedDetail('@acme', ['web', 'lib'])).toBe('@acme: lib, web; cli removed');
  });

  it('says no examples when none is kept', () => {
    expect(plannedDetail('@acme', [])).toBe('@acme: no examples; lib, cli, web removed');
  });
});
