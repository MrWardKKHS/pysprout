// Validates questions/*.yaml and generates the files the browser downloads.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isScalar, parseDocument, visit } from 'yaml';
import {
  completionProof,
  hiddenTestDigest,
  normalizeOutput,
  proofCommitment,
  sealPack,
  sha256Text,
} from '../src/lib/judge/core.mjs';

const SOURCE = 'questions';
const SITE_BANK = join('public', 'bank');
const DEFAULT_LIMITS = { timeSeconds: 2, memoryMb: 64 };
const CATEGORIES = new Set(['Numbers', 'Choices', 'Repetition', 'Text', 'Collections', 'Grids', 'Number patterns']);
const XP_BANDS = new Set([50, 75, 100, 125, 150]);
const FIELDS = new Set([
  'id', 'title', 'category', 'xp', 'order', 'story', 'input', 'output', 'thingsToKnow',
  'examples', 'hint', 'solution', 'concepts', 'hiddenTests', 'limits',
]);
const REVIEW_RESOURCES = [
  [['modulo', 'remainder', 'integer division', 'division', 'arithmetic', 'integers', 'floats', 'decimals'],
    { label: 'Review numbers and operators in Python', url: 'https://docs.python.org/3/tutorial/introduction.html#using-python-as-a-calculator' }],
  [['strings', 'slicing', 'indexing', 'case conversion', 'formatting', 'replacement'],
    { label: 'Review text in Python', url: 'https://docs.python.org/3/tutorial/introduction.html#text' }],
  [['conditionals', 'if', 'elif', 'else', 'and', 'or', 'not', 'not equal', 'equality', 'comparison', 'comparisons', 'boolean logic'],
    { label: 'Review choices in Python', url: 'https://docs.python.org/3/tutorial/controlflow.html#if-statements' }],
  [['for loop', 'for loops', 'while loop', 'while loops', 'loops', 'range', 'counter', 'accumulator', 'sentinel'],
    { label: 'Review loops in Python', url: 'https://docs.python.org/3/tutorial/controlflow.html' }],
  [['lists', 'tuples', 'sets', 'dictionaries', 'sorting'],
    { label: 'Review collections in Python', url: 'https://docs.python.org/3/tutorial/datastructures.html' }],
];

const isText = (value) => typeof value === 'string';
const filled = (value) => isText(value) && value.trim() !== '';
const filledList = (value) => Array.isArray(value) && value.length > 0 && value.every(filled);
const number = (value) => (filled(value) ? Number(value) : NaN);

/**
 * The failsafe schema reads every value as text, so 007, 1.50 and yes stay exactly
 * as written instead of becoming 7, 1.5 and true.
 * @param {string} text
 */
export function loadQuestionText(text) {
  const document = parseDocument(text, { schema: 'failsafe' });
  // Warnings count too: an unquoted "!oG" would otherwise silently become "oG".
  const [problem] = [...document.errors, ...document.warnings];
  if (problem) throw problem;
  // An unquoted " #" starts a comment, so "Item #3" would silently become "Item".
  visit(document, {
    Scalar(_key, node) {
      if (isScalar(node) && node.comment && node.type === 'PLAIN')
        throw new Error(`a value contains " #${node.comment}". Put the whole value in quotes.`);
    },
  });
  return document.toJS();
}

/** @param {string} path */
export function loadQuestion(path) {
  return { id: basename(path, '.yaml'), ...loadQuestionText(readFileSync(path, 'utf8')) };
}

/** @param {any} question */
export function validateQuestion(question) {
  const errors = [];
  for (const field of Object.keys(question))
    if (!FIELDS.has(field)) errors.push(`unknown field "${field}"`);
  for (const field of ['title', 'category', 'story', 'input', 'output', 'hint', 'solution'])
    if (!filled(question[field])) errors.push(`${field} is required`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(question.id))
    errors.push('the file name must be lowercase words joined by hyphens');
  if (!CATEGORIES.has(question.category))
    errors.push('category must be one of the approved broad categories');
  if (!XP_BANDS.has(number(question.xp)))
    errors.push('xp must use a supported band: 50, 75, 100, 125, or 150');
  if (!Number.isInteger(number(question.order)))
    errors.push('order must be a whole number');
  if (question.limits !== undefined && !(number(question.limits?.timeSeconds) > 0 && number(question.limits?.memoryMb) > 0))
    errors.push('time and memory limits must be positive');

  if (!filledList(question.thingsToKnow))
    errors.push('add at least one beginner-friendly thingsToKnow item');
  else if (
    question.thingsToKnow.some((item) =>
      /(?:\b(?:input|int|float|range|len|lower|upper|replace|isupper)\s*\(|==|!=|\/\/|\b(?:for|while) loop\b|\brunning total\b|\bcounter (?:starts|increases)\b)/i.test(item),
    )
  )
    errors.push('thingsToKnow must not reveal Python syntax or the solution strategy');
  if (!filledList(question.concepts))
    errors.push('add at least one private internal concept');

  // A program that reads nothing has only one possible run, so one example is enough.
  const examples = Array.isArray(question.examples) ? question.examples : [];
  const hiddenTests = question.hiddenTests ?? [];
  const readsNothing = examples.length > 0 && examples.every((example) => example?.input === '');
  if (examples.length < (readsNothing ? 1 : 2))
    errors.push('at least two visible examples are required');
  examples.forEach((example, index) => {
    if (!isText(example?.input) || !isText(example?.output) || !filled(example?.explanation))
      errors.push(`visible example ${index + 1} needs input, output, and explanation`);
  });

  if (!Array.isArray(hiddenTests) || (!readsNothing && hiddenTests.length < 3))
    errors.push('at least three hidden tests are required');
  else {
    hiddenTests.forEach((test, index) => {
      if (Object.keys(test ?? {}).sort().join() !== 'input,output')
        errors.push(`hidden test ${index + 1} may contain only input and output`);
      if (!isText(test?.input) || !isText(test?.output))
        errors.push(`hidden test ${index + 1} needs input and output`);
    });
    const answers = new Set(hiddenTests.map((test) => normalizeOutput(String(test?.output))));
    if (hiddenTests.length > 1 && answers.size === 1)
      errors.push('the hidden tests all expect the same answer, so printing it would pass');
  }

  if (/\b(?:from 1 to n|given n|for each i)\b/i.test(`${question.title} ${question.story} ${question.input} ${question.output}`))
    errors.push('replace abstract pronumerals with concrete language');
  return errors;
}

function reviewResource(concepts) {
  const lowered = new Set(concepts.map((concept) => concept.toLowerCase()));
  const match = REVIEW_RESOURCES.find(([names]) => names.some((name) => lowered.has(name)));
  return match ? match[1] : null;
}

function feedRecord(question) {
  const outputs = [...question.examples, ...(question.hiddenTests ?? [])].map((test) => normalizeOutput(test.output));
  return {
    id: question.id,
    revision: sha256Text(JSON.stringify(question)).slice(0, 12),
    title: question.title,
    category: question.category,
    story: question.story,
    input: question.input,
    output: question.output,
    thingsToKnow: question.thingsToKnow,
    examples: question.examples,
    xp: Number(question.xp),
    limits: question.limits
      ? { timeSeconds: Number(question.limits.timeSeconds), memoryMb: Number(question.limits.memoryMb) }
      : DEFAULT_LIMITS,
    proofCommitment: proofCommitment(completionProof(question.id, outputs)),
  };
}

function pack(question) {
  return {
    sealed: sealPack(question.id, {
      hint: question.hint,
      solution: question.solution,
      review: reviewResource(question.concepts),
      hiddenTests: (question.hiddenTests ?? []).map((test, index) => ({
        input: test.input,
        digest: hiddenTestDigest(question.id, index, normalizeOutput(test.output)),
      })),
    }),
  };
}

function main() {
  const files = readdirSync(SOURCE).filter((file) => file.endsWith('.yaml'));
  const questions = [];
  const errors = [];
  const titles = new Set();
  for (const file of files) {
    let question;
    try {
      question = loadQuestion(join(SOURCE, file));
    } catch (error) {
      errors.push(`${file}: ${error.message}`);
      continue;
    }
    errors.push(...validateQuestion(question).map((error) => `${file}: ${error}`));
    const title = String(question.title).trim().toLowerCase();
    if (titles.has(title)) errors.push(`${file}: duplicate title`);
    titles.add(title);
    questions.push(question);
  }
  if (errors.length) {
    console.error(errors.join('\n'));
    return 1;
  }
  questions.sort((a, b) => Number(a.order) - Number(b.order) || a.id.localeCompare(b.id));
  rmSync(SITE_BANK, { recursive: true, force: true });
  mkdirSync(join(SITE_BANK, 'packs'), { recursive: true });
  writeFileSync(join(SITE_BANK, 'questions.json'), JSON.stringify(questions.map(feedRecord)));
  for (const question of questions)
    writeFileSync(join(SITE_BANK, 'packs', `${question.id}.json`), JSON.stringify(pack(question)));
  console.log(`Built ${questions.length} questions`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main();
