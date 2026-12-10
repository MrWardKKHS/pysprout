// Validates questions/<tier>/*.yaml and generates the files the browser downloads.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
import {
  DEFAULT_TIER,
  MEMORY_LIMIT_OPTIONS,
  TIERS,
  TIERS_BY_ID,
  TIME_LIMIT_OPTIONS,
} from '../src/lib/tiers.mjs';

const TIME_LIMITS = new Set(TIME_LIMIT_OPTIONS);
const MEMORY_LIMITS = new Set(MEMORY_LIMIT_OPTIONS);

const SOURCE = 'questions';
const SITE_BANK = join('public', 'bank');
const FIELDS = new Set([
  'id', 'title', 'category', 'xp', 'order', 'story', 'input', 'output', 'thingsToKnow',
  'examples', 'hint', 'solution', 'concepts', 'hiddenTests', 'limits', 'allowedImports',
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

/**
 * @param {any} question
 * @param {typeof TIERS[number]} [tier]
 */
export function validateQuestion(question, tier = TIERS_BY_ID[DEFAULT_TIER]) {
  const errors = [];
  const categories = new Set(tier.categories);
  const xpBands = new Set(tier.xpBands);
  const tierImports = new Set(tier.allowedImports);

  for (const field of Object.keys(question))
    if (!FIELDS.has(field)) errors.push(`unknown field "${field}"`);
  for (const field of ['title', 'category', 'story', 'input', 'output', 'hint', 'solution'])
    if (!filled(question[field])) errors.push(`${field} is required`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(question.id))
    errors.push('the file name must be lowercase words joined by hyphens');
  if (!categories.has(question.category))
    errors.push(`category must be one of the approved ${tier.label} categories`);
  if (!xpBands.has(number(question.xp)))
    errors.push(`xp must use a supported ${tier.label} band: ${tier.xpBands.join(', ')}`);
  if (!Number.isInteger(number(question.order)))
    errors.push('order must be a whole number');
  if (question.limits !== undefined) {
    const time =
      question.limits?.timeSeconds !== undefined
        ? number(question.limits.timeSeconds)
        : tier.defaultLimits.timeSeconds;
    const memory =
      question.limits?.memoryMb !== undefined
        ? number(question.limits.memoryMb)
        : tier.defaultLimits.memoryMb;
    if (!TIME_LIMITS.has(time))
      errors.push(`time limit must be one of: ${TIME_LIMIT_OPTIONS.join(', ')} seconds`);
    if (!MEMORY_LIMITS.has(memory))
      errors.push(`memory limit must be one of: ${MEMORY_LIMIT_OPTIONS.join(', ')} MB`);
  }
  if (question.allowedImports !== undefined) {
    if (!Array.isArray(question.allowedImports) || !question.allowedImports.every(filled))
      errors.push('allowedImports must be a list of module names');
    else if (question.allowedImports.some((name) => !tierImports.has(name)))
      errors.push(
        tier.allowedImports.length
          ? `allowedImports for ${tier.label} may only include: ${tier.allowedImports.join(', ')}`
          : `${tier.label} questions cannot allow imports`,
      );
  }

  if (!filledList(question.thingsToKnow))
    errors.push('add at least one beginner-friendly thingsToKnow item');
  else if (
    tier.strictBeginnerRules &&
    question.thingsToKnow.some((item) =>
      /(?:\b(?:input|int|float|range|len|lower|upper|replace|isupper)\s*\(|==|!=|\/\/|\b(?:for|while) loop\b|\brunning total\b|\bcounter (?:starts|increases)\b)/i.test(item),
    )
  )
    errors.push('thingsToKnow must not reveal Python syntax or the solution strategy');
  if (!filledList(question.concepts))
    errors.push('add at least one private internal concept');

  const examples = Array.isArray(question.examples) ? question.examples : [];
  const hiddenTests = question.hiddenTests ?? [];
  if (examples.length < 2)
    errors.push('at least two visible examples are required');
  examples.forEach((example, index) => {
    if (!isText(example?.input) || !isText(example?.output) || !filled(example?.explanation))
      errors.push(`visible example ${index + 1} needs input, output, and explanation`);
  });
  if (examples.length > 0 && examples.every((example) => example?.input === ''))
    errors.push('questions must read input');

  if (!Array.isArray(hiddenTests) || hiddenTests.length < 3)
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

  if (
    tier.strictBeginnerRules &&
    /\b(?:from 1 to n|given n|for each i)\b/i.test(`${question.title} ${question.story} ${question.input} ${question.output}`)
  )
    errors.push('replace abstract pronumerals with concrete language');
  return errors;
}

function reviewResource(concepts) {
  const lowered = new Set(concepts.map((concept) => concept.toLowerCase()));
  const match = REVIEW_RESOURCES.find(([names]) => names.some((name) => lowered.has(name)));
  return match ? match[1] : null;
}

function feedRecord(question, tier) {
  const outputs = [...question.examples, ...(question.hiddenTests ?? [])].map((test) => normalizeOutput(test.output));
  return {
    id: question.id,
    tier: tier.id,
    revision: sha256Text(JSON.stringify({ tier: tier.id, question })).slice(0, 12),
    title: question.title,
    category: question.category,
    story: question.story,
    input: question.input,
    output: question.output,
    thingsToKnow: question.thingsToKnow,
    examples: question.examples,
    xp: Number(question.xp),
    limits: {
      timeSeconds:
        question.limits?.timeSeconds !== undefined
          ? Number(question.limits.timeSeconds)
          : tier.defaultLimits.timeSeconds,
      memoryMb:
        question.limits?.memoryMb !== undefined
          ? Number(question.limits.memoryMb)
          : tier.defaultLimits.memoryMb,
    },
    allowedImports: question.allowedImports ?? tier.allowedImports,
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
  const errors = [];
  const ids = new Set();
  const titles = new Set();
  const byTier = new Map();

  for (const entry of readdirSync(SOURCE)) {
    if (entry.endsWith('.yaml')) {
      errors.push(
        `${entry}: move question files into a tier folder (${TIERS.map((tier) => `questions/${tier.id}/`).join(', ')})`,
      );
    }
  }

  for (const tier of TIERS) {
    const dir = join(SOURCE, tier.id);
    const files = existsSync(dir)
      ? readdirSync(dir).filter((file) => file.endsWith('.yaml'))
      : [];
    const questions = [];
    for (const file of files) {
      let question;
      try {
        question = loadQuestion(join(dir, file));
      } catch (error) {
        errors.push(`${tier.id}/${file}: ${error.message}`);
        continue;
      }
      errors.push(...validateQuestion(question, tier).map((error) => `${tier.id}/${file}: ${error}`));
      if (ids.has(question.id)) errors.push(`${tier.id}/${file}: duplicate question id "${question.id}"`);
      ids.add(question.id);
      const title = String(question.title).trim().toLowerCase();
      if (titles.has(title)) errors.push(`${tier.id}/${file}: duplicate title`);
      titles.add(title);
      questions.push(question);
    }
    questions.sort((a, b) => Number(a.order) - Number(b.order) || a.id.localeCompare(b.id));
    byTier.set(tier.id, questions);
  }

  if (errors.length) {
    console.error(errors.join('\n'));
    return 1;
  }

  rmSync(SITE_BANK, { recursive: true, force: true });
  mkdirSync(join(SITE_BANK, 'packs'), { recursive: true });

  const manifest = [];
  const tierSummaries = [];
  let total = 0;

  for (const tier of TIERS) {
    const questions = byTier.get(tier.id) ?? [];
    const records = questions.map((question) => feedRecord(question, tier));
    mkdirSync(join(SITE_BANK, tier.id), { recursive: true });
    writeFileSync(join(SITE_BANK, tier.id, 'questions.json'), JSON.stringify(records));
    for (const question of questions)
      writeFileSync(join(SITE_BANK, 'packs', `${question.id}.json`), JSON.stringify(pack(question)));
    for (const record of records) {
      manifest.push({
        id: record.id,
        tier: tier.id,
        xp: record.xp,
        proofCommitment: record.proofCommitment,
      });
    }
    tierSummaries.push({
      id: tier.id,
      label: tier.label,
      subtitle: tier.subtitle,
      description: tier.description,
      count: records.length,
      xpBands: tier.xpBands,
      allowedImports: tier.allowedImports,
    });
    total += records.length;
  }

  writeFileSync(
    join(SITE_BANK, 'tiers.json'),
    JSON.stringify({
      defaultTier: DEFAULT_TIER,
      tiers: tierSummaries,
      manifest,
    }),
  );

  const summary = tierSummaries.map((tier) => `${tier.label}: ${tier.count}`).join(', ');
  console.log(`Built ${total} questions (${summary})`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exitCode = main();
