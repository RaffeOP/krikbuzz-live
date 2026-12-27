// Checks that saved settings work normally, and that a browser without storage breaks nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readStored, writeStored } from './storage';

const useStorage = (storage: Partial<Storage>) => vi.stubGlobal('localStorage', storage);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('stored values', () => {
  it('are read back from the browser and can be removed', () => {
    const saved = new Map<string, string>();
    useStorage({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
      removeItem: (key) => void saved.delete(key),
    });

    writeStored('bell', 'on');
    expect(readStored('bell')).toBe('on');
    writeStored('bell', null);
    expect(readStored('bell')).toBeNull();
  });

  it('last for the visit if the browser blocks its storage', () => {
    const refuse = () => {
      throw new DOMException('Access is denied', 'SecurityError');
    };
    useStorage({ getItem: refuse, setItem: refuse, removeItem: refuse });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(readStored('bell')).toBeNull();
    writeStored('bell', 'on');
    expect(readStored('bell')).toBe('on');
    writeStored('bell', null);
    expect(readStored('bell')).toBeNull();
  });
});
