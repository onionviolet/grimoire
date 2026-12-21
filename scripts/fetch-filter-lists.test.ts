import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error Plain Node script without type declarations.
import { httpError, resolveRevision, withRetries } from './fetch-filter-lists.mjs';

const SHA = 'a'.repeat(40);
const URL = 'https://example.test/list.txt';

function retry() {
  const wait = vi.fn(async (ms: number) => void ms);
  return { delays: [10, 20], wait };
}

describe('filter list downloads', () => {
  it('retries a 403 and then succeeds', async () => {
    const options = retry();
    const task = vi.fn().mockRejectedValueOnce(httpError(URL, 403)).mockResolvedValue('list');
    await expect(withRetries('test', task, options)).resolves.toBe('list');
    expect(options.wait.mock.calls).toEqual([[10]]);
  });

  it('still fails when the refusal persists', async () => {
    const options = retry();
    const task = vi.fn().mockRejectedValue(httpError(URL, 403));
    await expect(withRetries('test', task, options)).rejects.toThrow('HTTP 403');
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('does not retry a missing file', async () => {
    const task = vi.fn().mockRejectedValue(httpError(URL, 404));
    await expect(withRetries('test', task, retry())).rejects.toThrow('HTTP 404');
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('waits as long as the server asks, up to a minute', async () => {
    const options = retry();
    const task = vi.fn()
      .mockRejectedValueOnce(httpError(URL, 429, '5'))
      .mockRejectedValueOnce(httpError(URL, 429, '3600'))
      .mockResolvedValue('list');
    await withRetries('test', task, options);
    expect(options.wait.mock.calls).toEqual([[5_000], [60_000]]);
  });
});

describe('filter list revision', () => {
  it('uses the revision the release chose without a lookup', async () => {
    const lsRemote = vi.fn();
    await expect(resolveRevision({ pinned: SHA, lsRemote })).resolves.toBe(SHA);
    expect(lsRemote).not.toHaveBeenCalled();
  });

  it('rejects a pinned value that is not a full commit', async () => {
    await expect(resolveRevision({ pinned: 'master' })).rejects.toThrow('not a full commit hash');
  });

  it('reads the newest commit from git and retries an empty answer', async () => {
    const lsRemote = vi.fn().mockResolvedValueOnce('').mockResolvedValue(`${SHA}\trefs/heads/master\n`);
    await expect(resolveRevision({ pinned: '', lsRemote, retry: retry() })).resolves.toBe(SHA);
    expect(lsRemote).toHaveBeenCalledTimes(2);
  });
});
