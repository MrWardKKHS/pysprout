export const DEFAULT_TIER = 'seed';
export const TIME_LIMIT_OPTIONS = [0.5, 1, 2];
export const MEMORY_LIMIT_OPTIONS = [32, 64, 128];

export const TIERS = [
  {
    id: 'seed',
    label: 'Seed',
    subtitle: 'Beginner fundamentals',
    description:
      'Single-line inputs, core Python basics, and plenty of routine practice.',
    xpBands: [10, 20, 30, 40, 50],
    categories: [
      'Numbers',
      'Choices',
      'Repetition',
      'Text',
      'Collections',
      'Grids',
      'Number patterns',
    ],
    allowedImports: [],
    defaultLimits: { timeSeconds: 2, memoryMb: 64 },
    strictBeginnerRules: true,
  },
  {
    id: 'sapling',
    label: 'Sapling',
    subtitle: 'Intermediate problem solving',
    description:
      'Multi-value inputs, helper functions, larger constraints, and core standard library tools.',
    xpBands: [40, 60, 80, 100, 120],
    categories: [
      'Numbers',
      'Choices',
      'Repetition',
      'Text',
      'Collections',
      'Grids',
      'Number patterns',
      'Simulation',
      'Algorithms',
    ],
    allowedImports: ['math', 'collections', 'string', 'itertools'],
    defaultLimits: { timeSeconds: 2, memoryMb: 64 },
    strictBeginnerRules: false,
  },
  {
    id: 'totara',
    label: 'Tōtara',
    subtitle: 'Senior algorithms & data structures',
    description:
      'Competition-style algorithmic challenges with graphs, dynamic programming, and efficiency limits.',
    xpBands: [80, 100, 120, 150, 200],
    categories: [
      'Algorithms',
      'Data structures',
      'Graphs',
      'Dynamic programming',
      'Geometry',
      'Number theory',
      'Strings',
      'Grids',
    ],
    allowedImports: [
      'math',
      'collections',
      'string',
      'itertools',
      'bisect',
      'heapq',
      'functools',
    ],
    defaultLimits: { timeSeconds: 2, memoryMb: 128 },
    strictBeginnerRules: false,
  },
];

export const TIERS_BY_ID = Object.fromEntries(
  TIERS.map((tier) => [tier.id, tier]),
);

export const ALLOWED_SANDBOX_IMPORTS = new Set(
  TIERS.flatMap((tier) => tier.allowedImports),
);
