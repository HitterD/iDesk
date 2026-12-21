import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// jsdom lacks the layout APIs used by cmdk and Radix popovers.
globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};
// Radix Select opens on pointerdown and captures the pointer.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

// Finish each test's leftover async work while jsdom still exists.
// A test can end while a query it started is still settling: TanStack Query hands
// the React update to a 0 ms timer, and Radix popovers (floating-ui) measure in a
// promise. If that runs after Vitest has torn jsdom down for the file, it throws
// "window is not defined" and fails CI even though every test passed. So unmount
// first (nothing new gets queued), then let the queued timers and promises run.
// This hook is registered before the test files' own hooks, so it runs after them.
afterEach(async () => {
    cleanup();
    // Fake timers never fire on their own; anything they hold is dropped with the file.
    if (vi.isFakeTimers()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
});
