// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadJob, DownloadJobState } from '../../types/downloadJobs';
import type { ElectronAPI } from '../../types/electron';
import DownloadHistory from './DownloadHistory';

vi.mock('react-i18next', () => ({ useTranslation: () => ({
  t: (key: string, values?: { count?: number }) => values?.count === undefined ? key : `${key} ${values.count}`,
}) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (id: string, state: DownloadJobState): DownloadJob => ({
  id, state, gamePath: '/game', updatedAt: '', args: { modId: 1, fileId: 1, fileName: `${id}.zip`, modName: 'Same mod' },
});

describe('saved downloads', () => {
  let root: Root;
  let host: HTMLDivElement;
  let previousApi: ElectronAPI;
  let jobs: DownloadJob[];
  let queueChanged: () => void;
  let settle: Map<string, { resolve: () => void; reject: (error: Error) => void }>;
  const retry = vi.fn((id: string) => new Promise<void>((resolve, reject) => { settle.set(id, { resolve, reject }); }));
  const remove = vi.fn(async (ids: string[]) => { jobs = jobs.filter(entry => !ids.includes(entry.id)); });
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === text);
  const setState = async (id: string, state: DownloadJobState) => {
    jobs = jobs.map(entry => entry.id === id ? { ...entry, state } : entry);
    await act(async () => queueChanged());
  };

  beforeEach(() => {
    retry.mockClear(); remove.mockClear();
    settle = new Map();
    jobs = [job('a', 'paused'), job('b', 'failed'), job('c', 'cancelled'), job('d', 'completed')];
    previousApi = window.electronAPI;
    window.electronAPI = {
      getDownloadJobs: async () => jobs, retryDownloadJob: retry, removeDownloadJobs: remove,
      onDownloadQueueUpdated: (listener: () => void) => { queueChanged = listener; return vi.fn(); },
    } as unknown as ElectronAPI;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    window.electronAPI = previousApi;
  });

  it('resumes every paused and failed download at once, oldest first, and leaves cancelled ones alone', async () => {
    await act(async () => root.render(<DownloadHistory />));
    await act(async () => button('downloadHistory.resumeAll 2')!.click());
    // Neither has finished installing yet, so the second did not wait for the first.
    expect(retry.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    expect(button('downloadHistory.resumeAll 2')).toBeUndefined();
  });

  it('can resume another download while one is still installing', async () => {
    await act(async () => root.render(<DownloadHistory />));
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>('button')].filter(node => node.textContent === 'downloadHistory.retry');
    expect(rows()).toHaveLength(3);
    await act(async () => rows()[2].click());
    await setState('a', 'downloading');
    await act(async () => rows()[1].click());
    expect(retry.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
  });

  it('reports a failed resume but not a cancelled one', async () => {
    await act(async () => root.render(<DownloadHistory />));
    await act(async () => button('downloadHistory.resumeAll 2')!.click());
    await act(async () => settle.get('a')!.reject(new Error('CANCELLED_BY_USER')));
    await act(async () => settle.get('b')!.resolve());
    expect(document.querySelector('[role=alert]')).toBeNull();
    await act(async () => button('downloadHistory.resumeAll 2')!.click());
    await act(async () => settle.get('a')!.resolve());
    await act(async () => settle.get('b')!.reject(new Error("Error invoking remote method 'retry-download-job': Error: No space left")));
    expect(document.querySelector('[role=alert]')?.textContent).toBe('No space left');
  });

  it('removes one download at once, but asks before removing all', async () => {
    await act(async () => root.render(<DownloadHistory />));
    // Newest first: completed d has no Remove, then c, b, a.
    await act(async () => button('downloadHistory.remove')!.click());
    expect(remove.mock.calls).toEqual([[['c']]]);
    await act(async () => button('downloadHistory.removeAll 2')!.click());
    expect(remove).toHaveBeenCalledTimes(1);
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('downloadHistory.removeAllMessage 2');
    await act(async () => [...dialog.querySelectorAll('button')].find(node => node.textContent === 'downloadHistory.remove')!.click());
    expect(remove.mock.calls[1]).toEqual([['a', 'b']]);
    expect(jobs.map(entry => entry.id)).toEqual(['d']);
    // Still fading out: the count must not drop to 0.
    expect(dialog.textContent).toContain('downloadHistory.removeAllMessage 2');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 250)); });
    expect(document.querySelector('[role=dialog]')).toBeNull();
  });

  it('keeps the open list on screen when the live queue takes over its button', async () => {
    await act(async () => root.render(<DownloadHistory compact />));
    await act(async () => button('downloadHistory.unfinished 2')!.click());
    await act(async () => root.render(<DownloadHistory compact triggerHidden />));
    expect(button('downloadHistory.unfinished 2')).toBeUndefined();
    expect(button('downloadHistory.resumeAll 2')).toBeDefined();
  });
});
