export const DURATION_OPTIONS = [30, 60, 120, 180, 300, 600] as const;

export type DurationOption = (typeof DURATION_OPTIONS)[number];

export type DrillScreen = 'settings' | 'play' | 'end' | 'history';

export function isDurationOption(value: number): value is DurationOption {
  return (DURATION_OPTIONS as readonly number[]).includes(value);
}

/**
 * Map a previously saved free-typed duration onto a dropdown option.
 * Ties prefer 120 s, then the shorter option.
 */
export function nearestDuration(seconds: number): DurationOption {
  if (!Number.isFinite(seconds)) return 120;
  const ranked = [...DURATION_OPTIONS].sort((a, b) => {
    const distance = Math.abs(a - seconds) - Math.abs(b - seconds);
    if (distance !== 0) return distance;
    if (a === 120) return -1;
    if (b === 120) return 1;
    return a - b;
  });
  return ranked[0] ?? 120;
}

export function durationChoice(value: number | null): number | null {
  if (value === null) return null;
  return isDurationOption(value) ? value : nearestDuration(value);
}

/** Timed drills ended with Esc are partial. Unlimited drills end only with Esc, so that is a normal finish. */
export function drillEnding(reason: 'time' | 'escape', durationSec: number | null): { completed: boolean } {
  return { completed: reason === 'time' || durationSec === null };
}

/** One Esc ends a drill. A repeated Esc must not also dismiss the end screen. */
export function escapeAction(screen: DrillScreen, repeat: boolean): 'finish' | 'leave' | 'ignore' {
  if (repeat) return 'ignore';
  if (screen === 'play') return 'finish';
  if (screen === 'end' || screen === 'history') return 'leave';
  return 'ignore';
}
