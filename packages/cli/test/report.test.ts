import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Outcome } from '../src/outcome';
import { tooOld } from '../src/pnpm';
import { failureFrom, renderText, usageFailure } from '../src/report';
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
