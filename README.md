# Zetamax

A keyboard-only mental arithmetic drill, in the style of [Zetamac](https://arithmetic.zetamac.com/), for pilot selection practice (ENAC, AEON/PASS). It runs entirely in the browser: no account, no server, no tracking.

Standard mode serves one problem at a time. The answer field advances as soon as the typed number is correct. Subtraction is the inverse of an addition, so answers are never negative. Division is the inverse of a multiplication, so answers are always whole numbers. Zetamac's default ranges are the starting preset: addition 2–100 + 2–100, multiplication 2–12 × 2–100, and subtraction and division as their inverses. The timer defaults to 120 seconds. Other lengths are 30 seconds through 10 minutes, or unlimited, which runs until you press Esc.

Chains are expressions such as `47 + 38 × 2` or `(125 − 48) ÷ 7`, solved with ordinary order of operations. Every intermediate value is a whole number. You can set the number of operations, the operand range, and whether parentheses are used.

Presets cover the Zetamac defaults, four-digit addition and subtraction, three-digit by two-digit multiplication, a harder mixed set, and two chain setups. Anything you change by hand is kept as a custom setup. The last settings are stored in this browser.

Each finished run is saved locally: date, mode, settings, score, and the time taken on every problem. History charts score over time for each setup, and average time by operation. Export and import are JSON; importing merges and skips duplicates.

## Keyboard

| Key | Where | Action |
| --- | --- | --- |
| Enter | Settings | Start |
| H | Settings or results | History |
| R | Drill or results | Restart immediately |
| Esc | Drill | End and save the score |
| Esc | Results or history | Back to settings |
| Digits, Backspace | Drill | Answer. No Enter key. |

Tab, Space, and the arrow keys operate the settings form.

## Scripts

```bash
npm install
npm test
npm run dev
npm run build
```

The dev server uses the same base path as GitHub Pages, so open `http://localhost:5173/zetamax/`.

## Tests

Vitest checks the generators (ranges, non-negative subtraction, exact division, chain evaluation and whole-number steps) and history import/export. GitHub Actions runs the tests and the production build before deploying.

## GitHub Pages

Pushes to `main` deploy `dist/` with GitHub Actions. The site is intended to be served at `https://vibedb.github.io/zetamax/`.

In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. The first successful run on `main` creates the `github-pages` environment.
