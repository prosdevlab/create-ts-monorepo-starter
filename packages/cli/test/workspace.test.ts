import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { rename as fsRename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  backUp,
  backupPath,
  holdsCwd,
  moveIntoPlace,
  onInterrupt,
  probePath,
  targetState,
  tempPath,
} from '../src/workspace';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ctms-ws-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const put = (dir: string, rel: string, content: string) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), content);
};

describe('paths', () => {
  it('builds the backup path in local time', () => {
    expect(backupPath(join('/x', 'my-tools'), new Date(2026, 9, 27, 10, 42, 5))).toBe(
      `${resolve('/x', 'my-tools')}.backup-20261027-104205`
    );
  });

  it('puts the temp folder beside the target', () => {
    const target = join(root, 'my-tools');
    const temp = tempPath(target);
    expect(dirname(temp)).toBe(root);
    expect(basename(temp)).toMatch(/^\.my-tools\.tmp-[0-9a-f]{8}$/);
    expect(dirname(tempPath('.'))).toBe(dirname(process.cwd()));
    expect(basename(tempPath(target, () => 'deadbeef'))).toBe('.my-tools.tmp-deadbeef');
  });
});

describe('path resolution', () => {
  it('treats a trailing slash like none', () => {
    const now = new Date(2026, 9, 27, 10, 42, 5);
    expect(backupPath('x/', now)).toBe(backupPath('x', now));
    expect(backupPath('.', now)).toBe(backupPath(process.cwd(), now));
  });
});

describe('targetState', () => {
  it('tells missing, empty and not-empty apart', async () => {
    const dir = join(root, 'a');
    expect(await targetState(dir)).toBe('missing');
    mkdirSync(dir);
    expect(await targetState(dir)).toBe('empty');
    put(dir, 'f.txt', 'x');
    expect(await targetState(dir)).toBe('not-empty');
    expect(await targetState(join(dir, 'f.txt'))).toBe('not-empty');
  });
});

describe('moveIntoPlace', () => {
  it('moves a folder into a missing target', async () => {
    const temp = join(root, '.t');
    put(temp, 'a/b.txt', 'hi');
    const target = join(root, 'out');
    await moveIntoPlace(temp, target);
    expect(readFileSync(join(target, 'a', 'b.txt'), 'utf8')).toBe('hi');
    expect(existsSync(temp)).toBe(false);
  });

  it('moves entries into an empty target', async () => {
    const temp = join(root, '.t');
    put(temp, 'a/b.txt', 'hi');
    put(temp, '.hidden', 'h');
    const target = join(root, 'out');
    mkdirSync(target);
    await moveIntoPlace(temp, target);
    expect(readdirSync(target).sort()).toEqual(['.hidden', 'a']);
    expect(existsSync(temp)).toBe(false);
  });

  it('retries a refused rename', async () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const target = join(root, 'out');
    const sleeps: number[] = [];
    const sleep = async (ms: number) => {
      sleeps.push(ms);
    };
    const refuse = (n: number, code = 'EPERM') => {
      let calls = 0;
      const err = Object.assign(new Error(code), { code });
      return {
        calls: () => calls,
        rename: (async () => {
          calls += 1;
          if (calls <= n) throw err;
        }) as never,
        err,
      };
    };

    const twice = refuse(2);
    await moveIntoPlace(temp, target, { rename: twice.rename, sleep });
    expect(twice.calls()).toBe(3);
    expect(sleeps).toEqual([100, 200]);

    sleeps.length = 0;
    const always = refuse(6);
    await expect(moveIntoPlace(temp, target, { rename: always.rename, sleep })).rejects.toBe(
      always.err
    );
    expect(sleeps).toEqual([100, 200, 400, 800, 1600]);
    expect(always.calls()).toBe(6);
  });

  it('names both paths when the target is on another device', async () => {
    const temp = join(root, '.t');
    const target = join(root, 'out');
    const err = Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    const attempt = moveIntoPlace(temp, target, {
      rename: (async () => {
        throw err;
      }) as never,
      sleep: async () => undefined,
    });
    await expect(attempt).rejects.toThrow(/different devices/);
    await expect(attempt).rejects.toThrow(temp);
    await expect(attempt).rejects.toThrow(target);
  });

  it('refuses a temp folder inside the target', async () => {
    const target = join(root, 'out');
    const temp = join(target, '.t');
    mkdirSync(temp, { recursive: true });
    await expect(moveIntoPlace(temp, target)).rejects.toThrow(/inside the target/);
    await expect(moveIntoPlace(target, target)).rejects.toThrow(/inside the target/);
    // A name that merely starts with two dots is still inside.
    const dotted = join(target, '..cache');
    mkdirSync(dotted);
    await expect(moveIntoPlace(dotted, target)).rejects.toThrow(/inside the target/);
  });

  it('retries EACCES only on win32', async () => {
    const err = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    const run = async (platform: NodeJS.Platform) => {
      const sleeps: number[] = [];
      await moveIntoPlace(join(root, '.t'), join(root, 'out'), {
        platform,
        rename: (async () => {
          if (sleeps.length < 1) throw err;
        }) as never,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      }).catch((error) => {
        if (error !== err) throw error;
        return 'refused';
      });
      return sleeps;
    };
    expect(await run('win32')).toEqual([100]);
    expect(await run('linux')).toEqual([]);
  });

  it('rethrows other errors without retrying', async () => {
    const sleeps: number[] = [];
    const err = Object.assign(new Error('nope'), { code: 'ENOENT' });
    await expect(
      moveIntoPlace(join(root, '.t'), join(root, 'out'), {
        rename: (async () => {
          throw err;
        }) as never,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
      })
    ).rejects.toBe(err);
    expect(sleeps).toEqual([]);
  });
});

describe('backUp', () => {
  it('keeps every file, including .git, in the backup', async () => {
    const target = join(root, 'proj');
    put(target, 'src/a.ts', 'const a = 1;\n');
    put(target, '.git/HEAD', 'ref: refs/heads/main\n');
    const bytes = Buffer.from([0, 255, 1, 2]);
    writeFileSync(join(target, 'bin.dat'), bytes);
    const now = new Date(2026, 9, 27, 10, 42, 5);
    const backup = await backUp(target, now);
    expect(backup).toBe(backupPath(target, now));
    expect(existsSync(target)).toBe(false);
    expect(readFileSync(join(backup, 'src/a.ts'), 'utf8')).toBe('const a = 1;\n');
    expect(readFileSync(join(backup, '.git/HEAD'), 'utf8')).toBe('ref: refs/heads/main\n');
    expect(readFileSync(join(backup, 'bin.dat')).equals(bytes)).toBe(true);
  });

  it('never overwrites an existing backup', async () => {
    const now = new Date(2026, 9, 27, 10, 42, 5);
    const target = join(root, 'proj');
    put(target, 'f', 'new');
    put(backupPath(target, now), 'f', 'old');
    const backup = await backUp(target, now);
    expect(backup).toBe(`${backupPath(target, now)}-1`);
    expect(readFileSync(join(backupPath(target, now), 'f'), 'utf8')).toBe('old');
    expect(readFileSync(join(backup, 'f'), 'utf8')).toBe('new');
  });

  const now = new Date(2026, 9, 27, 10, 42, 5);
  const project = () => {
    const target = join(root, 'proj');
    put(target, 'src/a.ts', 'a');
    put(target, '.git/HEAD', 'ref: refs/heads/main\n');
    put(target, 'notes.txt', 'n');
    return target;
  };

  it('reports the -1 path when the base name is taken', async () => {
    const target = project();
    mkdirSync(backupPath(target, now));
    const reported: string[] = [];
    const backup = await backUp(target, now, { cwd: root, onPath: (path) => reported.push(path) });
    expect(reported).toEqual([`${backupPath(target, now)}-1`]);
    expect(backup).toBe(reported[0]);
  });

  it('reports the path before the backup folder is made, in place, and before anything moves', async () => {
    const target = project();
    const seen: { exists: boolean; inTarget: string[] }[] = [];
    await backUp(target, now, {
      cwd: target,
      onPath: (path) =>
        seen.push({ exists: existsSync(path), inTarget: readdirSync(target).sort() }),
    });
    expect(seen).toEqual([{ exists: false, inTarget: ['.git', 'notes.txt', 'src'] }]);
  });

  it('moves the entries, not the folder, when the target is the current folder', async () => {
    const target = project();
    const backup = await backUp(target, now, { cwd: target });
    expect(backup).toBe(backupPath(target, now));
    expect(existsSync(target)).toBe(true);
    expect(readdirSync(target)).toEqual([]);
    expect(readdirSync(backup).sort()).toEqual(['.git', 'notes.txt', 'src']);
    expect(readFileSync(join(backup, '.git/HEAD'), 'utf8')).toBe('ref: refs/heads/main\n');
  });

  it('moves the entries, not the folder, when the target holds the current folder', async () => {
    const target = project();
    const backup = await backUp(target, now, { cwd: join(target, 'src') });
    expect(existsSync(target)).toBe(true);
    expect(readdirSync(target)).toEqual([]);
    expect(readFileSync(join(backup, 'src/a.ts'), 'utf8')).toBe('a');
  });

  it('renames the whole folder when the current folder is elsewhere', async () => {
    const target = project();
    const renames: [string, string][] = [];
    const rename = (async (from: string, to: string) => {
      renames.push([from, to]);
      await fsRename(from, to);
    }) as never;
    const backup = await backUp(target, now, { cwd: root, rename });
    expect(renames).toEqual([[target, backup]]);
    expect(existsSync(target)).toBe(false);
    // A sibling whose name only starts the same is not inside.
    const sibling = project();
    await backUp(sibling, now, { cwd: `${sibling}-other`, rename });
    expect(existsSync(sibling)).toBe(false);
  });

  it('retries a refused rename with the same schedule as moveIntoPlace', async () => {
    const target = project();
    const sleeps: number[] = [];
    let calls = 0;
    const rename = (async (from: string, to: string) => {
      calls += 1;
      if (calls <= 2) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      await fsRename(from, to);
    }) as never;
    const sleep = async (ms: number) => {
      sleeps.push(ms);
    };
    await backUp(target, now, { cwd: root, rename, sleep });
    expect(sleeps).toEqual([100, 200]);

    // EACCES is retried only on win32.
    const again = project();
    const eacces = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    sleeps.length = 0;
    const refuse = (async () => {
      throw eacces;
    }) as never;
    await expect(
      backUp(again, now, { cwd: root, rename: refuse, sleep, platform: 'linux' })
    ).rejects.toBe(eacces);
    expect(sleeps).toEqual([]);
    await expect(
      backUp(again, now, { cwd: root, rename: refuse, sleep, platform: 'win32' })
    ).rejects.toBe(eacces);
    expect(sleeps).toEqual([100, 200, 400, 800, 1600]);
  });

  it('stops at the first refused entry and says where the files are, deleting nothing', async () => {
    const target = project();
    let calls = 0;
    const rename = (async (from: string, to: string) => {
      calls += 1;
      if (calls === 2) throw Object.assign(new Error('nope'), { code: 'ENOTEMPTY' });
      await fsRename(from, to);
    }) as never;
    const backup = backupPath(target, now);
    const error = await backUp(target, now, { cwd: target, rename }).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain(`Couldn't move the old files aside`);
    expect(message).toContain(backup);
    expect(message).toContain(target);
    const left = readdirSync(target);
    const moved = readdirSync(backup);
    expect(left.length + moved.length).toBe(3);
    expect(moved).toHaveLength(1);
  });
});

describe('holdsCwd', () => {
  it('is true for the folder itself and its ancestors only', async () => {
    const target = join(root, 'proj');
    mkdirSync(join(target, 'a'), { recursive: true });
    mkdirSync(join(root, 'proj-2'));
    mkdirSync(join(target, '..cache'));
    expect(await holdsCwd(target, target)).toBe(true);
    expect(await holdsCwd(target, join(target, 'a'))).toBe(true);
    expect(await holdsCwd(target, root)).toBe(false);
    expect(await holdsCwd(target, join(root, 'proj-2'))).toBe(false);
    expect(await holdsCwd(join(target, 'a'), target)).toBe(false);
  });
});

describe('onInterrupt', () => {
  type Outcome = { removed: boolean; stopped: boolean };
  const listen = (temp: string, extra: Record<string, unknown> = {}) => {
    const exits: [number, Outcome][] = [];
    const off = onInterrupt(temp, {
      exit: (code, outcome) => exits.push([code, outcome]),
      live: () => false,
      ...extra,
    });
    return { exits, off };
  };

  it('removes the temp folder and exits 130', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const { exits, off } = listen(temp);
    try {
      process.emit('SIGINT');
      expect(existsSync(temp)).toBe(false);
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('handles SIGTERM and SIGHUP the same way, once', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const { exits, off } = listen(temp);
    try {
      process.emit('SIGHUP');
      process.emit('SIGTERM');
      expect(existsSync(temp)).toBe(false);
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('stops running children first, then removes the folder they wrote to', async () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const order: string[] = [];
    let release: (stopped: boolean) => void = () => undefined;
    const { exits, off } = listen(temp, {
      live: () => true,
      stop: () =>
        new Promise<boolean>((done) => {
          order.push('stop');
          release = (stopped) => {
            // A child that was still writing until it stopped.
            put(temp, 'late', 'y');
            done(stopped);
          };
        }),
      onStart: () => order.push('start'),
    });
    try {
      process.emit('SIGTERM');
      expect(order).toEqual(['start', 'stop']);
      expect(exits).toEqual([]);
      release(true);
      await new Promise((done) => setTimeout(done, 10));
      expect(existsSync(temp)).toBe(false);
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('reports a child that would not stop', async () => {
    const temp = join(root, '.t');
    const { exits, off } = listen(temp, { live: () => true, stop: async () => false });
    try {
      process.emit('SIGINT');
      await new Promise((done) => setTimeout(done, 10));
      expect(exits).toEqual([[130, { removed: true, stopped: false }]]);
    } finally {
      off();
    }
  });

  it('reports a temp folder it could not remove', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const { exits, off } = listen(temp, {
      remove: () => {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      },
    });
    try {
      process.emit('SIGINT');
      expect(exits).toEqual([[130, { removed: false, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('reports the temp folder removed when the removal throws but the folder is gone', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const { exits, off } = listen(temp, {
      // A failed run's own removal deleted the folder under this one, which threw on a missing entry.
      remove: (path: string) => {
        rmSync(path, { recursive: true, force: true });
        throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' });
      },
    });
    try {
      process.emit('SIGINT');
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('does nothing at all while active returns false', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const calls: string[] = [];
    const { exits, off } = listen(temp, {
      active: () => false,
      onStart: () => calls.push('start'),
      live: () => {
        calls.push('live');
        return false;
      },
    });
    try {
      process.emit('SIGINT');
      expect(calls).toEqual([]);
      expect(exits).toEqual([]);
      expect(existsSync(temp)).toBe(true);
    } finally {
      off();
    }
  });

  it('removes the scratch folders read at the signal, and ignores one it cannot remove', () => {
    const temp = join(root, '.t');
    put(temp, 'f', 'x');
    const scratch: string[] = [];
    const removed: string[] = [];
    const { exits, off } = listen(temp, {
      scratch: () => scratch,
      remove: (path: string) => {
        removed.push(path);
        if (path.endsWith('stuck')) throw new Error('EBUSY');
        rmSync(path, { recursive: true, force: true });
      },
    });
    // Made after registering: the getter is read when the signal is handled.
    scratch.push(join(root, 'ctms-pnpm-a'), join(root, 'stuck'));
    put(join(root, 'ctms-pnpm-a'), 'package.json', '{}');
    try {
      process.emit('SIGINT');
      expect(removed).toEqual([temp, join(root, 'ctms-pnpm-a'), join(root, 'stuck')]);
      expect(existsSync(join(root, 'ctms-pnpm-a'))).toBe(false);
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('with no temp folder, reports it removed', () => {
    const exits: [number, Outcome][] = [];
    const off = onInterrupt(undefined, {
      exit: (code, outcome) => exits.push([code, outcome]),
      live: () => false,
    });
    try {
      process.emit('SIGTERM');
      expect(exits).toEqual([[130, { removed: true, stopped: true }]]);
    } finally {
      off();
    }
  });

  it('registers through on, and touches no process listener', () => {
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    const before = signals.map((s) => process.listenerCount(s));
    let handler: (() => void) | undefined;
    const exits: number[] = [];
    const off = onInterrupt(join(root, '.t'), {
      on: (h) => {
        handler = h;
        return () => undefined;
      },
      exit: (code) => exits.push(code),
      live: () => false,
    });
    expect(signals.map((s) => process.listenerCount(s))).toEqual(before);
    handler?.();
    expect(exits).toEqual([130]);
    off();
  });

  it('stops listening once unregistered', () => {
    const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
    const before = signals.map((s) => process.listenerCount(s));
    const off = onInterrupt(join(root, '.t'), { exit: () => undefined });
    expect(signals.map((s) => process.listenerCount(s))).toEqual(before.map((n) => n + 1));
    off();
    expect(signals.map((s) => process.listenerCount(s))).toEqual(before);
  });
});

describe('probePath', () => {
  it('reads a missing, empty and non-empty folder, and a file', () => {
    const dir = join(root, 'd');
    expect(probePath(dir)).toBe('missing');
    mkdirSync(dir);
    expect(probePath(dir)).toBe('empty');
    put(dir, 'f', 'x');
    expect(probePath(dir)).toBe('not-empty');
    expect(probePath(join(dir, 'f'))).toBe('not-empty');
  });

  it('is unreadable for any error but a missing path, and never throws', () => {
    // A null byte fails the same way on every OS, with no errno at all.
    expect(probePath(join(root, 'a\0b'))).toBe('unreadable');
  });

  // Windows reports a path through a file as ENOENT, which is missing there; POSIX says ENOTDIR.
  it.skipIf(process.platform === 'win32')('is unreadable through a file', () => {
    put(root, 'file', 'x');
    expect(probePath(join(root, 'file', 'below'))).toBe('unreadable');
  });
});
