# PySprout Arena

## An experiment in vibecoding

This repo is an attempt to see if vibecoding can meaningfully produce educational resources for the classroom. 

Hours spent so far: 5.15 (before the sandbox session below)
Daily token use so far: 151%
Claude Code (Opus 5.5): ~1.7 hours runtime, 642k new tokens (+ 16.4M cached, excluding 2 subagents)
Claude Code (Opus 5.5), sandbox/debugger session: ~6 hours runtime, roughly 550k new tokens (+ ~32M cached), no subagents. These are the agent's own estimates; it cannot read exact usage.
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
- A **Sandbox** with a step-by-step debugger (see below)

## Sandbox

The **Arena | Sandbox** switch in the header moves between practising questions and
the Sandbox, a place to run any program and watch it work, in the spirit of Thonny's
debugger. It uses the same layout as an Arena question. The **Debug** button above a
question's editor opens that code in the Sandbox, already paused, with the question's
examples as input.

- **Run** (`Ctrl+Enter`) runs the program normally and shows its output, or the line
  of an error with an explanation. **Debug** (`F5`) runs it one step at a time.
- Steps are **expression by expression**. As Python works through a line, each part
  is replaced in the code by its value (`total + number` → `4 + 10` → `14`), with an
  outline around the part being worked out. Conditions show every part in turn,
  including when `and`/`or` stop early, and say which way an `if` or `while` goes.
- **Storing a value is its own step**: "Make a new variable called `word` and store
  'the' in it", "Store 1 in `counts[word]`", "Store the new function in the variable
  `area`". A `for` loop follows Python's real order. Its list is looked up once, then
  each turn asks for the next item ("Is there another item in `words`? Yes: the next
  one is 'cat'"), stores it in the loop variable, and finally finds there are none left.
- A **plain-language explanation** of each step sits just above the timeline, so the
  code never moves. For example: "Work out `total + number`, then store the result in
  `total`", "Look up `n`: it is 3", or "`factorial()` is finished and sends back 6".
- Each **function call opens its own window** over the code, under the line that
  called it. Recursive calls open windows inside one another, so the caller's
  half-worked-out line stays visible. The `def` line shows what each parameter was
  given (`def area(width = 3, height = 5)`).
- **Variables** shows every global name, including functions. Below them, behind a
  thin divider each ("inside factorial(n=3)"), come the variables of every function
  call in progress, oldest first, so the newest is last. Parameters are labelled and,
  on the call itself, marked as "passed in". Looking up a variable
  highlights its row, new and changed values are highlighted, and shared objects are
  labelled. Lists are drawn as indexed boxes and dicts and objects as tables.
- Typing in the code while debugging does nothing, and gives the **Stop** button a
  small shake to show how to get back to editing.
- **Animations** (a switch next to Share, remembered per browser, and off by default
  when the device asks for reduced motion). On a single step forward:
  - **Lookups** fly out of the Variables table to the code.
  - **Stores** fly from the outlined variable in the code into the table.
  - **Arguments** fly from the call into the new function's parameters.
  - **Return values** fly from the `return` line back to the call.
  - **Input and output:** `input()` takes its line out of the Input box, and `print`
    sends its text into Output.
  - **Opening and closing:** new values pop into place in the code. Function windows,
    call-stack entries, scope sections and new variable rows animate in, and fade out
    when they finish.

  This lives in `src/lib/motion.ts`. Elements name themselves with `data-anchor` (a
  place values fly from or to) and `data-exit` (fades out when removed). After each
  step is drawn, the page compares where those were before and after, so the rest of
  the code only has to name the places.
- **Step into** (`F7`), **Step over** (`F6`, finishes the outlined expression or the
  line), **Step out** (`F8`), **Resume** to the next breakpoint (`F5`), **Back**
  (`F9`) and **Stop** (`Shift+F5`) sit on the code card's header, which stays on
  screen when the page scrolls, with a timeline and play button below the code.
  Click a line number to set a breakpoint.
- **Input** marks which lines `input()` has read, and **Output** highlights what was
  just printed. **Examples** loads starter programs (loops, functions, recursion,
  recursive Fibonacci, a tricky `and`/`or`/`not` condition, aliasing, dictionaries and
  a bug hunt), and **Share** copies a link that
  opens the same code and input. The **?** button explains the controls and colours.

### Share links

Nothing is uploaded: the code and input travel inside the link, after `#z=`,
compressed with the browser's built-in deflate. The part after `#` is never sent to
the server. When a friend opens the link, the Sandbox unpacks it, then removes it from
the address bar, so refreshing keeps their edits. If they already have code of their
own in the Sandbox, they are asked before it is replaced. Links are snapshots, and very
long programs make long links that some chat apps may cut short.

### How it works

Stepping a live Python program needs the page to block on the worker, which needs
cross-origin isolation headers that GitHub Pages cannot send. Instead,
`public/judge/debugger-worker.mjs` records the whole run, and the page moves through
the recording, which is also why stepping backwards works. The tracer is in
`public/judge/sandbox.mjs`, so a program gets exactly the judge's built-ins, imports
and blocked attributes.

- `sys.settrace` records lines, calls, returns and errors in `main.py`, never library
  code.
- Before running, the program's syntax tree is rewritten so that each expression `E`
  becomes `__ps_after__(__ps_before__(n), E)`, a `for` loop's items come through
  `__ps_loop__`, and each assignment, `def` and `class` is followed by
  `__ps_stored__(n)`. These report each step without changing what the program does.
- The tracer also sends where each expression and statement is, so the page can draw
  values in place and write the explanations.

A recording stops after 20,000 steps or 10 seconds, and uses up to 128 MB. Steps are
streamed to the page as they happen, so a program that never ends can still be
stepped through up to the point where it was stopped. Values are shown through
Python's built-in `repr`, never one the program defines. Input has to be typed in
before running, since the page cannot pause Python to wait for it.
`scripts/test_debugger.mjs` tests the recorder and runs as part of `npm run check`.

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
hostile programs, tests the Sandbox's recorder, then lints, type-checks and builds.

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
