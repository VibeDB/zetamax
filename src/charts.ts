import { formatSeconds } from './format';
import type { OperationAverage, ScoreSeries } from './history';
import { formatPaceValue } from './recap';

const COLORS = ['#1e3a5f', '#8c4a32', '#2f6f5e', '#6b4c7a', '#8a6a2f', '#3f5f8a'];

const SVG = 'http://www.w3.org/2000/svg';

export function renderScoreChart(host: HTMLElement, series: ScoreSeries[]): void {
  host.replaceChildren();
  if (series.length === 0) {
    host.append(note('Finish a session to see 2-minute chunks over time.'));
    return;
  }

  const ranked = [...series].sort((a, b) => lastTime(b) - lastTime(a));
  const shown = ranked.slice(0, 6);
  const width = 720;
  const height = 280;
  const pad = { left: 46, right: 16, top: 16, bottom: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const scores = shown.flatMap((item) => item.points.map((point) => point.score));
  const times = shown.flatMap((item) => item.points.map((point) => point.t));
  const { max, step } = axisMax(Math.max(...scores, 0));
  const minT = Math.min(...times);
  const maxT = Math.max(...times);
  const withTime = maxT - minT < 36 * 60 * 60 * 1000;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': '2-minute chunks over time for each setup',
  });

  for (let value = 0; value <= max + step / 10; value += step) {
    const y = pad.top + innerH - (value / max) * innerH;
    svg.append(
      svgEl('line', {
        x1: String(pad.left),
        y1: String(y),
        x2: String(width - pad.right),
        y2: String(y),
        stroke: '#e0dbd3',
      }),
    );
    const label = svgEl('text', {
      x: String(pad.left - 8),
      y: String(y + 4),
      'text-anchor': 'end',
      fill: '#6d675f',
      'font-size': '12',
    });
    label.textContent = formatPaceValue(value);
    svg.append(label);
  }

  shown.forEach((item, index) => {
    const color = COLORS[index % COLORS.length] ?? COLORS[0]!;
    const rawX = item.points.map((point, pointIndex) =>
      xAt(point.t, pointIndex, item.points.length, minT, maxT, innerW),
    );
    const spreadX = spreadChartX(rawX, 0, innerW);
    const coords = item.points.map((point, pointIndex) => {
      const x = pad.left + (spreadX[pointIndex] ?? rawX[pointIndex] ?? 0);
      const y = pad.top + innerH - (point.score / max) * innerH;
      return { x, y, title: point.title };
    });
    if (coords.length > 1) {
      svg.append(
        svgEl('polyline', {
          fill: 'none',
          stroke: color,
          'stroke-width': '1.75',
          points: coords.map((coord) => `${coord.x},${coord.y}`).join(' '),
        }),
      );
    }
    for (const coord of coords) {
      const mark = svgEl('circle', {
        cx: String(coord.x),
        cy: String(coord.y),
        r: '3.5',
        fill: color,
      });
      const tip = svgEl('title', {});
      tip.textContent = coord.title;
      mark.append(tip);
      svg.append(mark);
    }
  });

  const first = svgEl('text', {
    x: String(pad.left),
    y: String(height - 10),
    fill: '#6d675f',
    'font-size': '12',
  });
  first.textContent = stamp(minT, withTime);
  const last = svgEl('text', {
    x: String(width - pad.right),
    y: String(height - 10),
    'text-anchor': 'end',
    fill: '#6d675f',
    'font-size': '12',
  });
  last.textContent = minT === maxT ? '' : stamp(maxT, withTime);
  svg.append(first, last);

  const legend = document.createElement('div');
  legend.className = 'legend';
  shown.forEach((item, index) => {
    const row = document.createElement('span');
    const swatch = document.createElement('i');
    swatch.className = 'swatch';
    swatch.style.background = COLORS[index % COLORS.length] ?? COLORS[0]!;
    row.append(swatch, document.createTextNode(item.label));
    legend.append(row);
  });

  host.append(svg, legend);
  if (ranked.length > shown.length) {
    host.append(note(`Showing the ${shown.length} most recent setups.`));
  }
}

export function renderBarChart(host: HTMLElement, rows: OperationAverage[]): void {
  host.replaceChildren();
  if (rows.length === 0) {
    host.append(note('Answer a few problems to see which operations take longest.'));
    return;
  }

  const width = 720;
  const rowH = 40;
  const height = rows.length * rowH + 8;
  const labelW = 132;
  const valueW = 120;
  const gap = 12;
  const max = Math.max(...rows.map((row) => row.avgMs), 1);
  const barW = width - labelW - valueW - gap;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': 'Average answer time by operation, slowest first',
  });

  rows.forEach((row, index) => {
    const y = 8 + index * rowH;
    const mid = y + 14;
    const label = svgEl('text', {
      x: '0',
      y: String(mid),
      fill: '#1c1b19',
      'font-size': '14',
    });
    label.textContent = row.label;
    const track = svgEl('rect', {
      x: String(labelW),
      y: String(y + 4),
      width: String(barW),
      height: '16',
      rx: '2',
      fill: '#e7e2da',
    });
    const widthPx = Math.max(2, (row.avgMs / max) * barW);
    const bar = svgEl('rect', {
      x: String(labelW),
      y: String(y + 4),
      width: String(widthPx),
      height: '16',
      rx: '2',
      fill: '#1e3a5f',
    });
    const value = svgEl('text', {
      x: String(labelW + barW + gap),
      y: String(mid),
      fill: '#6d675f',
      'font-size': '13',
    });
    value.textContent = `${formatSeconds(row.avgMs)} · ${row.count}`;
    svg.append(label, track, bar, value);
  });

  host.append(svg);
}

function axisMax(maxScore: number): { max: number; step: number } {
  if (!Number.isFinite(maxScore) || maxScore <= 0) return { max: 1, step: 1 };
  if (maxScore <= 5) return { max: Math.max(maxScore, 1), step: 1 };
  const rough = maxScore / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / pow;
  const nice = fraction >= 5 ? 5 : fraction >= 2 ? 2 : 1;
  const step = nice * pow;
  return { max: Math.ceil(maxScore / step) * step, step };
}

function xAt(t: number, index: number, count: number, minT: number, maxT: number, width: number): number {
  if (maxT === minT) {
    if (count <= 1) return width / 2;
    return (index / (count - 1)) * width;
  }
  return ((t - minT) / (maxT - minT)) * width;
}

/** Keep consecutive chunk points readable when a long session is tiny on a multi-day axis. */
export function spreadChartX(xs: readonly number[], minX: number, maxX: number, gap = 16): number[] {
  if (xs.length <= 1) return [...xs];
  const out = [...xs];
  for (let i = 1; i < out.length; i++) {
    const previous = out[i - 1] ?? minX;
    const current = out[i] ?? previous;
    if (current < previous + gap) out[i] = previous + gap;
  }
  const last = out[out.length - 1] ?? maxX;
  if (last <= maxX) return out;
  const overflow = last - maxX;
  const slack = (out[0] ?? minX) - minX;
  const shift = Math.min(overflow, Math.max(0, slack));
  if (shift > 0) {
    for (let i = 0; i < out.length; i++) out[i] = (out[i] ?? 0) - shift;
  }
  const shiftedLast = out[out.length - 1] ?? maxX;
  if (shiftedLast <= maxX) return out;
  const origin = out[0] ?? minX;
  const span = shiftedLast - origin;
  const available = maxX - origin;
  if (span <= 0 || available <= 0) return out;
  const scale = available / span;
  for (let i = 0; i < out.length; i++) {
    out[i] = origin + ((out[i] ?? origin) - origin) * scale;
  }
  return out;
}

function lastTime(series: ScoreSeries): number {
  return series.points[series.points.length - 1]?.t ?? 0;
}

function stamp(t: number, withTime: boolean): string {
  const date = new Date(t);
  if (withTime) {
    return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function note(text: string): HTMLParagraphElement {
  const paragraph = document.createElement('p');
  paragraph.className = 'note';
  paragraph.textContent = text;
  return paragraph;
}

function svgEl<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}
