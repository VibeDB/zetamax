/** @vitest-environment jsdom */

import { describe, expect, it } from 'vitest';
import { renderBarChart, renderScoreChart, spreadChartX } from '../src/charts';
import type { OperationAverage, ScoreSeries } from '../src/history';

describe('spreadChartX', () => {
  it('leaves already separated points alone', () => {
    expect(spreadChartX([0, 40, 80], 0, 100)).toEqual([0, 40, 80]);
  });

  it('fans out collapsed chunk points so a long session stays readable', () => {
    expect(spreadChartX([50, 50, 50], 0, 200)).toEqual([50, 66, 82]);
  });

  it('shifts a spread cluster left when it would run past the axis', () => {
    expect(spreadChartX([190, 190, 190], 0, 200)).toEqual([168, 184, 200]);
  });
});

describe('renderScoreChart', () => {
  it('shows an empty note when there is no series', () => {
    const host = document.createElement('div');
    renderScoreChart(host, []);
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('Finish a session');
  });

  it('draws a line, points, and a legend for a saved setup', () => {
    const host = document.createElement('div');
    const series: ScoreSeries[] = [
      {
        key: 'zetamac',
        label: 'Zetamac',
        points: [
          { t: Date.parse('2026-12-09T12:00:00.000Z'), score: 40, title: '40 / 2 min' },
          { t: Date.parse('2026-12-10T12:00:00.000Z'), score: 48, title: '48 / 2 min' },
        ],
      },
    ];
    renderScoreChart(host, series);
    const svg = host.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-label')).toMatch(/2-minute/);
    expect(svg?.querySelectorAll('circle')).toHaveLength(2);
    expect(svg?.querySelector('polyline')).not.toBeNull();
    expect(svg?.querySelector('title')?.textContent).toBe('40 / 2 min');
    expect(host.querySelector('.legend')?.textContent).toContain('Zetamac');
  });
});

describe('renderBarChart', () => {
  it('shows an empty note when no operations have been answered', () => {
    const host = document.createElement('div');
    renderBarChart(host, []);
    expect(host.querySelector('svg')).toBeNull();
    expect(host.textContent).toContain('Answer a few problems');
  });

  it('draws one bar per operation, slowest first', () => {
    const host = document.createElement('div');
    const rows: OperationAverage[] = [
      { operation: 'div', label: 'Division', avgMs: 2000, count: 3 },
      { operation: 'add', label: 'Addition', avgMs: 800, count: 5 },
    ];
    renderBarChart(host, rows);
    const svg = host.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-label')).toMatch(/operation/);
    const labels = [...(svg?.querySelectorAll('text') ?? [])].map((node) => node.textContent);
    expect(labels).toContain('Division');
    expect(labels).toContain('Addition');
    expect(svg?.querySelectorAll('rect').length).toBe(4);
    expect(host.textContent).toContain('2.00 s · 3');
  });
});
