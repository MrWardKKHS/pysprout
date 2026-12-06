# PySprout Arena

## An experiment in vibecoding

This repo is an attempt to see if vibecoding can meaningfully produce educational resources for the classroom. 

Hours spent so far: 5.15
Daily token use so far: 151%

Below is all the robot's. 

---

## What PySprout is

PySprout Arena is a local-first Python competition-practice app for beginners. A
student reads a short problem, writes a complete Python program that accepts
input and prints output, runs it against visible examples, and submits it to a
judge containing additional hidden tests.

The app currently includes 130 questions across numbers, choices, repetition,
text, collections, grids and number patterns. The emphasis is copious practice
of basic programming ideas rather than teaching Python syntax directly.

The student interface includes:

- A blank Python editor with line numbers and keyboard indentation
- Separate **Run examples** and **Submit** actions
- Beginner-friendly runtime error messages
- At least two explained visible examples for every question
- Hidden judge tests and finite execution limits
- A searchable question library with available, completed and all-question views
- Saved code drafts for every question
- Hint and solution unlocks that reduce the points available
- Daily XP, streaks, recent completions and a completion celebration

## Run on a local network

Requirements:

- Node.js 22.13 or newer
- Python 3

Install the dependencies and start all three local services:

```powershell
npm install
npm run dev:lan
```

Open `http://localhost:3000` on the host computer. Student devices on the same
network can use `http://HOST-IP:3000`. If Windows Firewall asks, allow access only
on private networks.

This starts:

- The PySprout web app on port `3000`
- The Python judge on port `8789`
- The localhost-only Question Workshop service on port `8790`

Student browsers communicate with the judge through the web app at
`/api/judge`. They do not need direct access to port `8789`.

## Question Workshop

Open `http://localhost:3000/workshop` on the host computer after starting
PySprout with `npm run dev:lan`.

The workshop can create, validate, edit, duplicate and delete questions. It runs
each reference solution against all of its tests before saving and rebuilds the
runtime question bank after a successful change. Its writing form follows the
rules in `QUESTION_WRITING_GUIDE.md`.

The authoring service listens only on the host computer. It is intentionally not
included in the Docker deployment and cannot be used from student devices.

## How questions are stored

Each editable question is a separate JSON file in `question-bank/source/`. The
source record contains the public wording and examples together with private
concept labels, hints, the reference solution and hidden tests.

The source files generate two runtime files:

- `question-bank/questions.json` contains only information sent to students
- `question-bank/private.json` contains hints, solutions and judge tests

Do not edit either generated runtime file directly. After changing source files,
run:

```powershell
npm run questions:validate
npm run questions:build
```

`question-bank/question.schema.json` describes the complete source-question
shape. `QUESTION_WRITING_GUIDE.md` contains the content and difficulty rules.

## What the judge does

This is a deliberately restricted beginner-Python runner, not an interactive
Python REPL. For every test case, the judge starts a fresh isolated Python
process and supplies the test input through standard input.

It currently applies:

- A 2-second wall-clock limit per test case
- A 64 MB memory limit
- A 64 KB output limit
- A 20 KB submission limit
- A maximum of four submissions being judged concurrently
- A limited set of beginner-appropriate Python built-ins
- No normal Python imports
- Audit-hook blocking for file, process, operating-system and network operations
- Hidden-test output and error suppression

Windows monitors the child process working set. Linux additionally applies
operating-system CPU, address-space and output-file limits. The Docker setup adds
a non-root user, read-only filesystem, blocked outbound networking, dropped Linux
capabilities, and container-wide process and memory limits.

These are useful layers for a trusted classroom network. They are not a strong
enough security boundary for arbitrary hostile users on the public internet.

## Student progress and privacy

Student state is stored only in that browser's local storage. It includes:

- Completed question IDs and completion dates
- XP penalties from unlocking help
- The latest code draft for every opened question

XP, the daily goal, streaks and recent completions are calculated from that local
state. Clearing the browser's site data resets the student's progress. Progress
does not follow a student between devices and there is currently no login,
central database or teacher results dashboard.

The public question feed omits internal concept labels, hints, solutions, hidden
test inputs, expected hidden outputs and hidden-test diagnostics. However, the
unlock and XP system is motivational rather than tamper-proof because progress
is browser-controlled.

## Checks before committing or deploying

Run the complete check with:

```powershell
npm run deploy:check
```

It:

1. Validates all source questions.
2. Runs every reference solution against every visible and hidden test.
3. Checks the application source.
4. Regenerates the runtime question bank.
5. Creates a production build.

At the time of this update, that covers 130 questions and 658 judge tests.

Useful individual commands are:

| Command | Purpose |
| --- | --- |
| `npm run dev:lan` | Run the app, judge and Question Workshop for development |
| `npm run workshop` | Run only the localhost authoring service |
| `npm run questions:validate` | Validate all source questions |
| `npm run questions:build` | Regenerate the public and private runtime banks |
| `npm run judge:check` | Run every reference solution against every test |
| `npm run lint` | Check the application and project scripts |
| `npm run build` | Regenerate the question bank and build the web app |
| `npm start` | Run a completed production build and its local judge |

## Deploy with Docker

The simplest repeatable deployment for a trusted local network is Docker:

```powershell
docker compose up --build -d
```

This builds and runs the web app and judge together on port `3000`. Set the
`PYSPROUT_PORT` environment variable before starting if the host must use a
different port.

Stop it with:

```powershell
docker compose down
```

More detail is in `DEPLOYMENT.md`.

## Deployment boundary

The web application can be deployed separately only when
`PYSPROUT_JUDGE_URL` points to a reachable judge service. A normal static or
Cloudflare web deployment cannot run the local Python judge by itself.

Do not expose the current combined deployment directly to the public internet.
A public version needs authentication, rate limiting, abuse monitoring and a
dedicated sandbox such as disposable containers or microVMs for untrusted code.
It would also need a deliberate privacy design before collecting identifiable
student records.
