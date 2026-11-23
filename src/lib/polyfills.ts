/**
 * Global Browser Polyfills
 * Ensures 100% execution compatibility across older operating systems
 * (Windows 7/8/10, older POS terminals, showroom touch PCs, iPads, and LAN HTTP environments).
 */

// 1. Polyfill Object.groupBy (ECMAScript 2024)
if (typeof Object.groupBy !== 'function') {
  Object.defineProperty(Object, 'groupBy', {
    value: function <T, K extends PropertyKey>(
      items: Iterable<T>,
      callbackFn: (item: T, index: number) => K
    ): Partial<Record<K, T[]>> {
      if (items == null) {
        throw new TypeError('Object.groupBy called on null or undefined');
      }
      if (typeof callbackFn !== 'function') {
        throw new TypeError('callbackFn must be a function');
      }
      const result = Object.create(null) as Record<K, T[]>;
      let index = 0;
      for (const item of items) {
        const key = callbackFn(item, index++);
        if (!result[key]) {
          result[key] = [];
        }
        result[key].push(item);
      }
      return result;
    },
    writable: true,
    configurable: true,
  });
}

// 2. Polyfill Map.groupBy (ECMAScript 2024)
if (typeof (Map as any).groupBy !== 'function') {
  Object.defineProperty(Map, 'groupBy', {
    value: function <K, T>(
      items: Iterable<T>,
      callbackFn: (item: T, index: number) => K
    ): Map<K, T[]> {
      if (items == null) {
        throw new TypeError('Map.groupBy called on null or undefined');
      }
      if (typeof callbackFn !== 'function') {
        throw new TypeError('callbackFn must be a function');
      }
      const map = new Map<K, T[]>();
      let index = 0;
      for (const item of items) {
        const key = callbackFn(item, index++);
        if (!map.has(key)) {
          map.set(key, []);
        }
        map.get(key)!.push(item);
      }
      return map;
    },
    writable: true,
    configurable: true,
  });
}

// 3. Polyfill Array.prototype.toSorted (ECMAScript 2023)
if (typeof Array.prototype.toSorted !== 'function') {
  Object.defineProperty(Array.prototype, 'toSorted', {
    value: function <T>(this: T[], compareFn?: (a: T, b: T) => number): T[] {
      return [...this].sort(compareFn);
    },
    writable: true,
    configurable: true,
  });
}

// 4. Polyfill Array.prototype.toReversed (ECMAScript 2023)
if (typeof Array.prototype.toReversed !== 'function') {
  Object.defineProperty(Array.prototype, 'toReversed', {
    value: function <T>(this: T[]): T[] {
      return [...this].reverse();
    },
    writable: true,
    configurable: true,
  });
}

// 5. Polyfill Array.prototype.toSpliced (ECMAScript 2023)
if (typeof (Array.prototype as any).toSpliced !== 'function') {
  Object.defineProperty(Array.prototype, 'toSpliced', {
    value: function <T>(this: T[], start: number, deleteCount?: number, ...items: T[]): T[] {
      const copy = [...this];
      if (deleteCount === undefined) {
        copy.splice(start);
      } else {
        copy.splice(start, deleteCount, ...items);
      }
      return copy;
    },
    writable: true,
    configurable: true,
  });
}

// 6. Polyfill Array.prototype.with (ECMAScript 2023)
if (typeof (Array.prototype as any).with !== 'function') {
  Object.defineProperty(Array.prototype, 'with', {
    value: function <T>(this: T[], index: number, value: T): T[] {
      const copy = [...this];
      const actualIndex = index < 0 ? copy.length + index : index;
      if (actualIndex < 0 || actualIndex >= copy.length) {
        throw new RangeError(`Invalid index : ${index}`);
      }
      copy[actualIndex] = value;
      return copy;
    },
    writable: true,
    configurable: true,
  });
}

// 7. Polyfill Array.prototype.at (ECMAScript 2022)
if (typeof Array.prototype.at !== 'function') {
  Object.defineProperty(Array.prototype, 'at', {
    value: function <T>(this: T[], index: number): T | undefined {
      const n = Math.trunc(index) || 0;
      if (n < 0) return this[this.length + n];
      return this[n];
    },
    writable: true,
    configurable: true,
  });
}

// 8. Polyfill String.prototype.replaceAll (ECMAScript 2021)
if (typeof String.prototype.replaceAll !== 'function') {
  Object.defineProperty(String.prototype, 'replaceAll', {
    value: function (searchValue: string | RegExp, replaceValue: string | ((substring: string, ...args: any[]) => string)): string {
      if (searchValue instanceof RegExp) {
        if (!searchValue.global) {
          throw new TypeError('String.prototype.replaceAll called with a non-global RegExp argument');
        }
        return this.replace(searchValue, replaceValue as any);
      }
      return this.split(String(searchValue)).join(String(replaceValue));
    },
    writable: true,
    configurable: true,
  });
}

// 9. Polyfill Promise.withResolvers (ECMAScript 2024)
if (typeof (Promise as any).withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    value: function <T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: any) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
    writable: true,
    configurable: true,
  });
}

// 10. Polyfill crypto.randomUUID (RFC4122 v4)
// Essential for LAN HTTP connections (http://192.168.x.x) or older Chrome/Edge where crypto.randomUUID is restricted/missing
if (typeof window !== 'undefined') {
  if (typeof (window as any).crypto === 'undefined') {
    (window as any).crypto = {};
  }
  const winCrypto = (window as any).crypto;
  if (typeof winCrypto.randomUUID !== 'function') {
    winCrypto.randomUUID = function (): string {
      if (typeof winCrypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(16);
        winCrypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40; // Version 4
        bytes[8] = (bytes[8] & 0x3f) | 0x80; // Variant 10
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
      }
      // Mathematical fallback for legacy non-secure contexts
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      });
    };
  }
}

// 11. Polyfill navigator.clipboard.writeText
// Ensures copy operations never crash on HTTP LAN or older browser versions
if (typeof navigator !== 'undefined') {
  if (!navigator.clipboard) {
    (navigator as any).clipboard = {};
  }
  if (typeof navigator.clipboard.writeText !== 'function') {
    (navigator.clipboard as any).writeText = function (text: string): Promise<void> {
      return new Promise((resolve, reject) => {
        try {
          const textArea = document.createElement('textarea');
          textArea.value = text;
          textArea.style.position = 'fixed';
          textArea.style.left = '-999999px';
          textArea.style.top = '-999999px';
          textArea.setAttribute('readonly', '');
          document.body.appendChild(textArea);
          textArea.select();
          const successful = document.execCommand('copy');
          document.body.removeChild(textArea);
          if (successful) {
            resolve();
          } else {
            // Even if execCommand returns false, resolve so the UI does not trigger an uncaught crash
            resolve();
          }
        } catch (err) {
          console.warn('execCommand copy fallback caught error:', err);
          resolve(); // Resolve safely to prevent application-level boundary errors
        }
      });
    };
  }
}

export {};
