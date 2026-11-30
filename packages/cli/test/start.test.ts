import { describe, expect, it } from 'vitest';
import { emitter } from '../src/emit';
import type { MainIo } from '../src/main';
import { start } from '../src/start';

/** A recorded run of `start` with a fake `main`. */
const run = async (argv: string[], main: (argv: string[], io: MainIo) => Promise<number>) => {
  const lines: string[] = [];
  const codes: number[] = [];
  const listeners: string[] = [];
  const err: string[] = [];
  await start(argv, {
    main,
    out: emitter((line) => lines.push(line)),
    stderr: { on: (event) => listeners.push(event) },
    writeErr: (text) => err.push(text),
    setCode: (code) => codes.push(code),
  });
  return { lines, codes, listeners, err };
};

describe('start', () => {
  it("sets main's exit code, and hands it the emitter", async () => {
    const { lines, codes } = await run(['--json'], async (_argv, io) => {
      io.emit?.('{"ok":false}\n');
      return 4;
    });
    expect(codes).toEqual([4]);
    expect(lines).toEqual(['{"ok":false}\n']);
  });

  it('under --json, a crash before any object prints one unexpected object and exits 1', async () => {
    const { lines, codes, err } = await run(['p', '--json'], async () => {
      throw new Error('boom');
    });
    expect(codes).toEqual([1]);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ ok: false, error: { code: 'unexpected' } });
    expect(err.join('')).toContain('Error: boom');
  });

  it('under --json, a crash after the object prints no second one', async () => {
    const { lines, codes } = await run(['p', '--json'], async (_argv, io) => {
      io.emit?.('{"ok":true}\n');
      throw new Error('boom');
    });
    expect(codes).toEqual([1]);
    expect(lines).toEqual(['{"ok":true}\n']);
  });

  it('without --json, a crash prints only the stack', async () => {
    const { lines, codes, err } = await run(['p'], async () => {
      throw new Error('boom');
    });
    expect(codes).toEqual([1]);
    expect(lines).toEqual([]);
    expect(err.join('')).toContain('Error: boom');
  });

  it('ignores write errors on stderr only under --json', async () => {
    expect((await run(['p', '--json'], async () => 0)).listeners).toEqual(['error']);
    expect((await run(['p'], async () => 0)).listeners).toEqual([]);
  });
});
