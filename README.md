# PySprout Arena

## An experiment in vibecoding

This repo is an attempt to see if vibecoding can meaningfully produce educational resources for the classroom. 

Hours spent so far: 5.15
Daily token use so far: 151%
Claude Code (Opus 5.5): ~1.7 hours runtime, 642k new tokens (+ 16.4M cached, excluding 2 subagents)
Antigravity (Gemini 4 Neon): ~1.2 hours runtime, token count unavailable to agent

Below is all the robot's. 

---

## What PySprout is

PySprout Arena is a Python competition-practice site for beginners. A student reads
a short problem, writes a complete Python program that reads input and prints
output, runs it against visible examples, and submits it against hidden tests.

There are 234 questions across three tiers: 224 in **Seed** (numbers, choices,
repetition, text, collections, grids and number patterns), 5 in **Sapling**
(intermediate concepts solvable with straightforward approaches), and 5 in
**Tōtara** (senior algorithms, graphs, dynamic programming and efficiency stress
tests). The emphasis in Seed is copious practice of basic programming ideas
rather than teaching Python syntax directly.

It is a static website. Student code runs in the student's own browser through
[Pyodide](https://pyodide.org), so there is no server to run or secure.

Students get:

- A Python editor with line numbers, keyboard indentation and full-box click focus
- Separate **Run examples** and **Submit** actions, plus a two-step `Ctrl+Enter` (`⌘+Enter` on Mac) shortcut that runs examples first and submits once they pass unchanged
- Difficulty tiers (**Seed**, **Sapling**, **Tōtara**) with shared XP and streak tracking
- Beginner-friendly error messages
- A searchable question library
- Saved code drafts for every question
- Hint and solution unlocks that reduce the points available
- Daily XP, streaks, recent completions and a completion celebration
- A small report button on each question that opens a pre-filled GitHub issue

## Run it

Requirements: Node.js 22.13 or newer.

```sh
npm install
npm run dev
```

Open `http://localhost:5173`. The dev server also listens on your network address,
so other devices on the same network can use it.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the site for development |
| `npm run questions` | Validate the questions and rebuild the browser files |
| `npm run check` | Run everything below, as the deployment does |
| `npm run build` | Write the site to `dist` |
| `npm start` | Serve `dist` on port 3000, including to a school network |
| `npm run lint` | Check the code |

`npm run check` validates every question, runs every reference solution against
every test in Pyodide (1,236 tests at the time of writing), tests the judge against
hostile programs, then lints, type-checks and builds.

## Deploy

Pushing to `master` deploys to GitHub Pages through
`.github/workflows/deploy.yml`, once the repository's **Settings > Pages > Source**
is set to **GitHub Actions**. Pull requests run the same checks through
`.github/workflows/check.yml`, so problems show up before merging.

`dist` is also a complete site that can be uploaded to any static host, in any
folder. It works over plain HTTP, so it can be served on a school network.

Students download about 13 MB on their first visit, less where the host compresses
files. The browser then caches it.

## Add or change questions

Each question is one readable YAML file in `questions/<tier>/` (`seed`, `sapling`,
or `totara`). See [CONTRIBUTING.md](CONTRIBUTING.md).

## How the judge works

Everything in a student's browser can be changed by that student, so the judge is
built so that a forged "correct" needs the correct answers, not just a changed
variable.

| Rule | How it is enforced |
| --- | --- |
| Correct answers | The browser holds salted SHA-256 digests of hidden outputs, never the outputs. The page compares digests itself, and student code runs in a separate worker that never sees them. |
| Hidden tests | Inputs reach the worker one at a time. Output is not shown, and errors give only their type, so `raise ValueError(input())` reveals nothing. |
| Time limit | 2 seconds per test by default. The page, not the worker, measures time and terminates the whole worker at the limit, so no Python code can catch or delay it. The first example to hit the limit ends the run. |
| Memory limit | 64 MB by default. The worker refuses WebAssembly heap growth beyond the limit, which makes Python raise `MemoryError`. Catching that error does not avoid the verdict. |
| Output limit | 64 KB. |
| Sandbox | A short list of built-ins and no imports in Seed (with curated read-only standard-library namespaces available in Sapling and Tōtara). A source check also rejects `__dunder__` attributes and routes to interpreter frames, and an audit hook blocks file, network and process operations. |
| Saved progress | A completion counts only with a proof derived from the correct output of every test, checked against a commitment in the question feed. Editing local storage cannot produce one, and saved XP is capped at what the question can award. |

Measured against a fresh interpreter, a program can always use 64 MB and is refused
at around 76 MB at the latest. WebAssembly is 32-bit, so Python objects are about
half their 64-bit size and the limit holds more values than it would on a server.
Time is measured on the student's own device.

### What this does not stop

This is resilient enough for a learning tool, not tamper-proof. Anyone able to do
the following is past the point where this site is useful to them:

- Hidden inputs and solutions are in the browser, sealed with a key that ships with
  the site, and in plain text in this repository.
- Short answers such as `YES` can be guessed against their digest with a script.
- Proofs can be copied, and XP penalties for opening help live in local storage.

Treat XP and completions as motivation, not as assessment results.

## Student progress and privacy

Progress is stored only in that browser's local storage: completions and their
proofs, dates, XP and the latest code draft for every question. Clearing the
browser's site data resets it, and it does not follow a student between devices.
There are no accounts, no central database and no teacher dashboard.
