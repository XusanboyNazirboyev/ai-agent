import '@testing-library/jest-dom/vitest';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

Object.defineProperties(globalThis, {
  localStorage: {
    configurable: true,
    value: new MemoryStorage(),
  },
  sessionStorage: {
    configurable: true,
    value: new MemoryStorage(),
  },
});

// Locales load lazily in the app; tests read every catalog synchronously.
import { LOCALES, loadCatalog } from '@/i18n';
await Promise.all(LOCALES.map((locale) => loadCatalog(locale)));
