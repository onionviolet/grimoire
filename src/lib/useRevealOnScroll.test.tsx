// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useRevealOnScroll } from './useRevealOnScroll';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

it('reveals a step at a time, stops at the end and remembers the list', async () => {
  let reach = () => {};
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) { reach = () => callback([{ isIntersecting: true }]); }
    observe() {}
    disconnect() { reach = () => {}; }
  });
  function List() {
    const scroller = useRef<HTMLDivElement>(null);
    const { count, sentinelRef } = useRevealOnScroll('test', 50, scroller);
    return <div ref={scroller}><p>{count}</p>{count < 50 && <i ref={sentinelRef} />}</div>;
  }
  const host = document.createElement('div');
  let root = createRoot(host);
  await act(async () => root.render(<List />));
  expect(host.textContent).toBe('24');
  await act(async () => reach());
  expect(host.textContent).toBe('48');
  await act(async () => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(<List />));
  expect(host.textContent).toBe('48');
  await act(async () => reach());
  expect(host.textContent).toBe('50');
  expect(host.querySelector('i')).toBeNull();
  await act(async () => root.unmount());
});
