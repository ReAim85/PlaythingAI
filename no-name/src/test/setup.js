import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";

// jsdom can't scroll; the app scrolls to the top when the page changes.
window.scrollTo = () => {};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});
