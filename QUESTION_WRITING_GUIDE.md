# PySprout question-writing guide

Read this guide before adding, reviewing, or changing questions.

## Purpose and audience

PySprout gives Year 10 beginners copious, routine practice with the fundamentals
of programming competition input, processing, and output. It is not a syntax
course. Students learn Python syntax through repeated use.

Questions should make the intended concept a natural or elegant solution without
explicitly telling students which Python construct to write.

## Curriculum boundary

Use:

- output, input, strings, integers, decimals, arithmetic and precedence
- comparisons, Boolean logic, if/elif/else and boundary cases
- for and while loops, counters, accumulators, sentinels and simple simulations
- string indexing, slicing, traversal and simple transformations
- lists, tuples, dictionaries and sets
- sorting, searching, counting, min/max, frequencies and simple common patterns
- common string methods, such as strip, split, join, find, startswith, endswith,
  replace, count, upper, lower, title and isdigit
- common list operations: indexing, slicing, append, insert, pop, remove, del,
  extend, sort, sorted, reverse, index and count
- common dictionary operations: looking up, adding, deleting, in, get, keys, values
  and items
- prefer what a beginner would commonly need over less common or niche methods
- comparison and logical operators, including not, parentheses and chained
  comparisons
- questions that combine two or three of these ideas
- digit arithmetic, divisibility, factors, primes and simple number reasoning
- carefully introduced 2D data and simple coordinate or geometry problems
- finite time and memory awareness where it arises naturally

Do not make functions a curriculum topic. Do not include recursion, classes,
file handling, APIs, databases, object-oriented design, or advanced algorithms.
Avoid material better suited to HackerRank or LeetCode.

Testing, debugging, decomposition, naming and efficiency should arise organically
through solving rather than having dedicated theory questions.

## Writing rules

1. Give every problem a small story, purpose, or situation. Keep it concrete and
   brief; do not merely instruct the student what Python to write.
2. State input and output separately and unambiguously.
3. Put every input value on its own line. Do not make students pull several
   values off one line when each could have had its own, as that adds load that
   does not help beginners. A single piece of text, such as a sentence, date or
   email address, is one value, and a solution may use `.split()` to work with it.
4. Avoid pronumerals and abstract mathematical wording such as “from 1 to n”.
   Say “from 1 to the final locker number” or similarly concrete language.
5. Give at least two genuinely different visible examples. Include a short,
   useful explanation for each.
6. Phrase constraints as beginner-friendly “Things to know”. Prefer “There will
   be from 1 to 20 scores” over symbolic inequalities.
7. Do not reveal the intended solution through the title, public category,
   visible test names, tags, or overly leading wording.
8. Public categories must stay broad: Numbers, Choices, Repetition, Text,
   Collections, Grids, or Number patterns.
9. Starter code is blank.
10. Use exact, simple output words and make capitalisation explicit.
11. Keep “Things to know” for constraints, terminology and necessary facts. Do
    not put the intended Python construct or solution strategy there.

## Practice progression and rewards

- Question order is an internal authoring aid, not a visible course sequence.
- Build several routine variations of foundational concepts before relying on
  them in mixed questions. The lower end of the bank should contain the most
  repetition. Repetition means practising a concept several times in different
  situations. It does not mean questions about repeated text or about how many
  times something occurs.
- Revisit familiar concepts in different stories and combinations so practice
  can be spaced and interleaved without repeating an identical answer.
- Use base XP bands to reflect expected effort within each tier:
  - **Seed** (`questions/seed/`): `10, 20, 30, 40, or 50`
  - **Sapling** (`questions/sapling/`): `40, 60, 80, 100, or 120`
  - **Tōtara** (`questions/totara/`): `80, 100, 120, 150, or 200`
  Do not inflate rewards for incidental story complexity.
- Students receive an additional independence bonus when they solve without
  opening help. Failed runs and submissions never reduce a reward.
- Completion records successful practice; it does not claim that a student has
  mastered the concept.

## Hints, solutions, and tests

- Hints give one useful conceptual nudge, not syntax to copy or a disguised
  full solution. The app may separately link to a curated syntax refresher.
- Solutions should be short, readable beginner Python with descriptive names.
- Do not use functions merely to demonstrate functions.
- Every problem must read input and needs at least two visible tests and at
  least three hidden tests.
- Hidden tests must not all expect the same answer, and they may expect no output.
- Output whitespace is ignored when judging, so a question cannot test exact
  spacing.
- Tests are anonymous. Never add revealing test names.
- Include boundaries, zero where allowed, repeated values, ordering changes,
  and other plausible mistakes.
- The public examples must exactly match the visible private tests.
- Hidden inputs, expected outputs, internal concepts, hints, and solutions must
  never be returned in the public question feed.

## Data locations and checks

- Editable source: one YAML file per question in `questions/<tier>/` (`seed`,
  `sapling`, or `totara`), named after its globally unique ID.
- The strict beginner rules above (single input value per line, no imports, no
  pronumerals, no functions as a topic) apply to **Seed**.
- **Sapling** introduces conceptually harder ideas (multi-value inputs, helper
  functions, queues, dictionaries, flood fill, sliding windows, and curated
  `math`/`collections`/`string`/`itertools` imports), while keeping input sizes
  modest so a straightforward or naive approach still passes comfortably.
- **Tōtara** targets senior competition algorithms and data structures (plus
  `bisect`/`heapq`/`functools`) and should set deliberate `limits` from the
  standard options (`0.5`, `1`, or `2` seconds; `32`, `64`, or `128` MB) with
  hidden tests that target common suboptimal approaches (e.g. quadratic time,
  adjacency matrices, coordinate arrays) and edge cases. Be generous with time
  limits since Pyodide runs on students' own devices — optimal solutions should
  finish with wide headroom (typically under ~10–15% of the time limit).
- `CONTRIBUTING.md` describes the file format and how to add a question.
- `public/bank/` is generated and not committed. Never edit it directly.
- Changing a test's output, or adding, removing or reordering tests, makes
  students solve that question again, because their saved completion no longer
  matches. Rewording a question does not.
- Run `npm run check` after editing the bank. It validates every question and runs
  every reference solution against every test.
