import { describe, expect, it } from 'vitest';
import { coarsePointer, visualViewportBox } from '../src/touch-play';

describe('coarsePointer', () => {
  it('follows the primary pointer media query', () => {
    expect(coarsePointer({ matches: true })).toBe(true);
    expect(coarsePointer({ matches: false })).toBe(false);
  });
});

describe('visualViewportBox', () => {
  it('uses the visual viewport when the keypad has shrunk it', () => {
    expect(visualViewportBox({ offsetTop: 12, height: 420 }, 800)).toEqual({ top: 12, height: 420 });
  });

  it('falls back to the window height when visualViewport is missing', () => {
    expect(visualViewportBox(null, 800)).toEqual({ top: 0, height: 800 });
  });
});
