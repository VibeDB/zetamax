# Zetamax

A mental arithmetic drill, in the style of [Zetamac](https://arithmetic.zetamac.com/), for pilot selection practice (ENAC, AEON/PASS). It runs entirely in the browser: no account, no server, no tracking. Answers are typed. French voice answers are optional. Local engines stay on the device; Deepgram and OpenAI are used only when you add your own key.

Standard mode serves one problem at a time. The answer field advances as soon as the typed number is correct. Subtraction is `(left + right) − left`, so answers are never negative. Division is `(left × right) ÷ left`, so the left range is the divisor and answers are always whole numbers. Zetamac's default ranges are the starting preset: addition 2–100 + 2–100, multiplication 2–12 × 2–100, subtraction of 2–100 from a sum in those ranges, and division by 2–12 with a quotient of 2–100. The timer defaults to 120 seconds. Other lengths are 30 seconds through 10 minutes, or unlimited, which runs until you press Esc or tap Stop.

Chains are expressions such as `47 + 38 × 2` or `(125 − 48) ÷ 7`, solved with ordinary order of operations. Every intermediate value is a whole number. You can set the number of operations, the operand range, and whether parentheses are used.

Presets cover the Zetamac defaults, four-digit addition and subtraction, three-digit by two-digit multiplication, a harder mixed set, and two chain setups. Anything you change by hand is kept as a custom setup. The last settings are stored in this browser.

Adaptive weighting is optional and off by default. When it is on, about three quarters of the questions are drawn from slower problems and patterns, so easy facts such as `12 × 10` drop off once you answer them quickly. Times are scored against your own pace. A genuinely slow answer can raise a weight, but a long interruption is ignored: pauses over 25 seconds, or over 15 seconds and 6× your median for that operation, do not train the model. If the page is hidden or the window loses focus during a question, that answer is still saved in History and still counts toward the score, but it is left out of the live weighting update. The profile is rebuilt from saved History, including earlier standard runs, and updates as you answer. History keeps adaptive drills on a separate line from ordinary runs of the same setup.

Each finished run is saved locally: date, mode, settings, score, and the time taken on every problem. Count in History is on by default; turning it off still shows the recap, but the drill is not saved. History charts 2-minute chunks over time for each setup, grouping runs of different lengths together, and average time by operation. Sessions longer than 2 minutes are split into consecutive 2-minute windows, with a very short leftover merged into the previous window. History also ranks answered problems from hardest to easiest with the same relative pace adaptive weighting uses. Adaptive and ordinary runs of the same ranges stay on separate lines. Export and import are JSON; importing merges and skips duplicates.

## Keyboard

| Key | Where | Action |
| --- | --- | --- |
| Enter | Settings | Start |
| H | Settings or results | History |
| R | Drill or results | Restart immediately |
| Esc | Drill | End and save the score |
| Esc | Results or history | Back to settings |
| Digits, Backspace | Drill | Answer. No Enter key. |
| Numpad Enter, numpad = | Drill | Confirm a wrong typed answer. The field turns red and the same problem stays. The next digit or minus replaces it. |

On a phone or other coarse-pointer device, the drill shows Stop, Confirm, and Restart so those actions work with only the numeric keypad. Confirm matches numpad Enter. The keypad Enter or Go key also confirms. Answers are never negative, so there is no minus key. Settings, the recap, and History stay usable on a narrow screen.

## Voice

The setup screen can turn on French voice answers. The choice of engine is stored in this browser, separately from drill settings, so it does not split History's score-over-time lines. The microphone is not requested until a drill starts.

The microphone is opened with echo cancellation, noise suppression, and auto gain. A high-pass filter removes rumble under 100 Hz, then RNNoise runs in an audio worklet when the browser can start it. If that worklet fails, recognition continues on the filtered stream. Nothing here needs `SharedArrayBuffer` or special page headers, so it can be hosted on GitHub Pages.

Local Whisper is the default. It runs a quantized Whisper model in the browser (`whisper-small` on desktop WebGPU, `whisper-base` on CPU or a phone). On first use it downloads those quantized weights from Hugging Face and caches them in the browser. Speech is cut into utterances by Silero VAD, or by a simple loudness gate if that model cannot load. Deepgram Nova-3 and OpenAI Realtime are optional streaming engines. Each needs an API key, which stays in this browser and is never written into a session or a History export. Local Vosk remains available as the small offline model.

A spoken number is typed into the answer one digit at a time. A partial that can still grow, such as « quatre », « trois », « cent », or « quarante », waits until the phrase settles, so « quatre-vingts » is not typed as 4 and « trois cent quatre-vingt-dix-neuf » is not typed as 3. If the recognizer clears that partial mid-number, the wait pauses until the rest of the phrase or a final result arrives. A finished number, including a teen such as « quinze », and any final result, type at once. Once the whole number is on screen, a match turns the field green and the next problem waits one second. A miss turns red immediately. The color clears when another spoken number starts, when you type, or when the drill moves on, restarts, ends, or voice is turned off. A typed answer stays plain unless you confirm a miss with numpad Enter or numpad =, which turns the field red. Correct typed answers still advance immediately. Typing keeps working at the same time. Ending a drill, pressing Esc, or turning voice off releases the microphone and drops any pending voice answer. A transcript that belongs to the previous question is ignored.

The Vosk model is the Apache-2.0 `vosk-model-small-fr-0.22` zip. The host that publishes it does not send CORS headers, so the Pages build downloads it into `dist/` and the site serves it from its own origin. It is not stored in git. After the first download the browser keeps a copy, and Vosk keeps the unpacked model in IndexedDB, so later drills can load it offline. Whisper's weights come from Hugging Face the first time that engine is used and are cached the same way.

Tab, Space, and the arrow keys operate the settings form.

## Scripts

```bash
npm install
npm test
npm run lint
npm run dev
npm run build
```

The dev server uses the same base path as GitHub Pages, so open `http://localhost:5173/zetamax/`.

## Tests

Vitest checks the generators (ranges, non-negative subtraction, exact division, chain evaluation and whole-number steps), history import/export, recap and chart helpers, settings, and the voice path. `npm run lint` typechecks the project. GitHub Actions runs the tests, the typecheck, and the production build before deploying.

## GitHub Pages

Pushes to `main` deploy `dist/` with GitHub Actions. The site is intended to be served at `https://vibedb.github.io/zetamax/`.

In the repository settings, set **Pages → Build and deployment → Source** to **GitHub Actions**. The first successful run on `main` creates the `github-pages` environment.
