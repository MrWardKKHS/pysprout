# Contributing questions

Each question is one YAML file in `questions/`. The file name is the question's ID,
so `questions/alarm-code.yaml` is the question `alarm-code`.

Read [QUESTION_WRITING_GUIDE.md](QUESTION_WRITING_GUIDE.md) first. It explains who
these questions are for and what makes a good one.

## Add a question

1. Copy a similar question to `questions/your-question-name.yaml`. Use lowercase
   words joined by hyphens.
2. Rewrite it, using the format below.
3. Run the checks:

   ```sh
   npm install
   npm run check
   ```

   This reports anything missing and runs your solution against every test.
4. Try it in the site with `npm run dev`, then open
   `http://localhost:5173/?question=your-question-name`.
5. Open a pull request.

## File format

```yaml
title: Alarm Code
category: Choices
xp: 75
order: 58
story: A shed alarm compares the entered code with the stored code and warns when they differ.
input: The first line gives the stored code. The second line gives the entered code.
output: Print ACCEPTED if the codes match. Otherwise, print WARNING.
thingsToKnow:
  - Codes may contain letters and digits.
  - Capital letters are different from lowercase letters.
examples:
  - input: |-
      A17
      A17
    output: ACCEPTED
    explanation: The entered code exactly matches the stored code.
  - input: |-
      gate5
      Gate5
    output: WARNING
    explanation: The capital letter makes the codes different.
hiddenTests:
  - input: |-
      1
      2
    output: WARNING
  - input: |-
      abc
      abc
    output: ACCEPTED
  - input: |-
      007
      7
    output: WARNING
hint: Compare the two complete strings. Any difference produces the warning.
solution: |-
  stored = input()
  entered = input()
  if entered != stored:
      print("WARNING")
  else:
      print("ACCEPTED")
concepts:
  - equality
  - not equal
  - strings
```

| Field | Meaning |
| --- | --- |
| `title` | Shown to students. Must be unique and must not give away the solution. |
| `category` | One of Numbers, Choices, Repetition, Text, Collections, Grids or Number patterns. |
| `xp` | 50, 75, 100, 125 or 150, by expected effort. |
| `order` | A whole number giving the question's place in the bank. Use the next free number. |
| `story`, `input`, `output` | The problem as students read it. |
| `thingsToKnow` | Constraints and necessary facts, not the solution strategy. |
| `examples` | At least two. Each has `input`, `output` and `explanation`. Students can see these. |
| `hiddenTests` | At least three. Each has only `input` and `output`, and they cannot all expect the same answer. |
| `hint` | One useful nudge. |
| `solution` | Short, readable beginner Python. |
| `concepts` | Private labels, used to link a review page from the hint. |
| `limits` | Optional. `timeSeconds` and `memoryMb` default to 2 and 64. |

A question that reads no input is the one exception: it needs one example with
`input: ""` and no `hiddenTests`. A test may also expect no output, using `output: ""`.

## YAML notes

- Use `|-` for anything longer than one line, such as most inputs and all solutions.
  Keep its lines indented, and the line breaks are kept exactly.
- Values are always read as text. `007`, `1.50` and `yes` stay exactly as written, so
  they do not need quotes.
- Quote a value if it starts with a special character such as `!`, `*` or `&`, or
  contains `: ` or ` #`, as in `input: "One colour: RED, AMBER, or GREEN."`. If you
  forget, `npm run check` reports the error.
- Start a line with `#` to leave a comment.
- If the first line of a `|-` block starts with spaces, use `|2-` instead.
