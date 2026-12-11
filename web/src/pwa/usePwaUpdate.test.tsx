import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Options {
  onNeedRefresh?: () => void;
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void;
}
let options: Options = {};
vi.mock('virtual:pwa-register', () => ({
  registerSW: (o: Options) => {
    options = o;
    return vi.fn();
  },
}));

const { usePwaUpdate } = await import('./usePwaUpdate');

function Probe() {
  const { needsRefresh } = usePwaUpdate();
  return <p>{needsRefresh ? 'new version' : 'current'}</p>;
}

function comeBackToTheTab() {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('usePwaUpdate', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks for a new version when the tab comes back into view, but not more than once a minute', () => {
    const update = vi.fn().mockResolvedValue(undefined);
    const view = render(<Probe />);
    act(() => options.onRegisteredSW?.('/sw.js', { update } as unknown as ServiceWorkerRegistration));

    // Just loaded: the browser has only now checked.
    comeBackToTheTab();
    expect(update).not.toHaveBeenCalled();

    vi.advanceTimersByTime(61_000);
    comeBackToTheTab();
    comeBackToTheTab();
    expect(update).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(61_000);
    comeBackToTheTab();
    expect(update).toHaveBeenCalledTimes(2);

    act(() => options.onNeedRefresh?.());
    expect(view.getByText('new version')).toBeTruthy();
  });
});
