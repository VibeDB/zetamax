/** True when the primary pointer is a finger or stylus rather than a mouse. */
export function coarsePointer(
  media: Pick<MediaQueryList, 'matches'> = window.matchMedia('(pointer: coarse)'),
): boolean {
  return media.matches;
}

/** Visible box of the page, shrinking when the on-screen keypad is open. */
export function visualViewportBox(
  viewport: Pick<VisualViewport, 'offsetTop' | 'height'> | null,
  fallbackHeight: number,
): { top: number; height: number } {
  if (!viewport) return { top: 0, height: fallbackHeight };
  return { top: viewport.offsetTop, height: viewport.height };
}
