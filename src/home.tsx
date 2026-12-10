import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Bug,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  HardDrive,
  Lightbulb,
  LockKeyhole,
  PartyPopper,
  Play,
  RotateCcw,
  Send,
  Sprout,
  Star,
  Terminal,
  Trophy,
} from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { PythonEditor } from '@/components/python-editor';
import { openInDebugger } from '@/lib/debugger';
import { ModeSwitch } from '@/components/mode-switch';
import { TierIcon, TierSwitcher } from '@/components/tier-switcher';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  loadTierQuestions,
  loadTiersIndex,
  type ManifestEntry,
  type Problem,
  type TierSummary,
} from '@/lib/bank';
import {
  boundedXp,
  isPythonReady,
  judgeSubmission,
  loadPack,
  startPython,
  verifiedCompletions,
  type Result,
} from '@/lib/judge';
import { DEFAULT_TIER, type TierId } from '@/lib/tiers';

type Verdict = 'idle' | 'judging' | 'examples_passed' | 'accepted' | 'wrong';
type Help = 'hint' | 'solution';
type HelpItem = { content?: string; review?: { label: string; url: string } };
const KEY = 'pysprout-state-v3',
  DAILY_GOAL = 3;
type PracticeLog = Record<string, string[]>;
type SavedState = {
  done?: string[];
  proofs?: Record<string, string>;
  supportUsed?: Record<string, Help>;
  drafts?: Record<string, string>;
  completedAt?: Record<string, string>;
  earnedXp?: Record<string, number>;
  practiceLog?: PracticeLog;
  lastTier?: string;
};

function readSavedState(): SavedState {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}') as SavedState;
  } catch {
    return {};
  }
}

const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
const SHORTCUT_LABEL = isMac ? '⌘↵' : 'Ctrl+↵';

export default function Home() {
  const [initialSaved] = useState<SavedState>(readSavedState);
  const [tiers, setTiers] = useState<TierSummary[]>([]),
    [manifest, setManifest] = useState<ManifestEntry[]>([]),
    [activeTier, setActiveTier] = useState<TierId>(DEFAULT_TIER),
    [bankReady, setBankReady] = useState(false),
    [tierLoading, setTierLoading] = useState(true),
    [problems, setProblems] = useState<Problem[]>([]),
    [loadError, setLoadError] = useState(''),
    [current, setCurrent] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>(
      () => initialSaved.drafts || {},
    ),
    [savedDone, setSavedDone] = useState<string[]>(() =>
      Array.isArray(initialSaved.done) ? initialSaved.done : [],
    ),
    [proofs, setProofs] = useState<Record<string, string>>(
      () => initialSaved.proofs || {},
    ),
    [supportUsed, setSupportUsed] = useState<Record<string, Help>>(
      () => initialSaved.supportUsed || {},
    ),
    [completedAt, setCompletedAt] = useState<Record<string, string>>(
      () => initialSaved.completedAt || {},
    ),
    [earnedXp, setEarnedXp] = useState<Record<string, number>>(
      () => initialSaved.earnedXp || {},
    ),
    [practiceLog, setPracticeLog] = useState<PracticeLog>(
      () => initialSaved.practiceLog || {},
    );
  const [reporting, setReporting] = useState(false),
    [help, setHelp] = useState<Help | null>(null),
    [helpText, setHelpText] = useState<
      Record<string, Partial<Record<Help, HelpItem>>>
    >({}),
    [helpLoading, setHelpLoading] = useState(false);
  const [verdict, setVerdict] = useState<Verdict>('idle'),
    [mode, setMode] = useState<'sample' | 'submit' | null>(null),
    [pythonLoading, setPythonLoading] = useState(false),
    [results, setResults] = useState<Result[]>([]),
    [error, setError] = useState(''),
    [staleResults, setStaleResults] = useState(false);
  const [celebrate, setCelebrate] = useState(false),
    [celebration, setCelebration] = useState<{
      title: string;
      bonus: number;
      reward: number;
    } | null>(null);
  const activeRun = useRef<AbortController | null>(null);
  const tierLoadSeq = useRef(0);
  const smartRunRef = useRef<() => void>(() => {});

  useEffect(() => {
    let live = true;
    // Load Python early so the first run is not the one that waits for it.
    startPython().catch(() => {});
    const savedTier = readSavedState().lastTier;

    const params = new URLSearchParams(location.search);
    const requestedQuestion = params.get('question');
    const requestedTier = params.get('tier');

    loadTiersIndex()
      .then(async (index) => {
        if (!live) return;
        setTiers(index.tiers);
        setManifest(index.manifest);
        const validTier = (id: string | null | undefined): id is TierId =>
          Boolean(id && index.tiers.some((tier) => tier.id === id));
        const questionTier = requestedQuestion
          ? index.manifest.find((entry) => entry.id === requestedQuestion)?.tier
          : undefined;
        const initialTier: TierId = questionTier
          ? questionTier
          : validTier(requestedTier)
            ? requestedTier
            : validTier(savedTier)
              ? savedTier
              : index.defaultTier;
        setActiveTier(initialTier);
        setBankReady(true);
        const seq = ++tierLoadSeq.current;
        const loaded = await loadTierQuestions(initialTier);
        if (!live || tierLoadSeq.current !== seq) return;
        setProblems(loaded);
        const requestedIndex = requestedQuestion
          ? loaded.findIndex((problem) => problem.id === requestedQuestion)
          : -1;
        setCurrent(requestedIndex >= 0 ? requestedIndex : 0);
        setTierLoading(false);
      })
      .catch(
        () =>
          live &&
          setLoadError(
            'The question bank could not be loaded. Please refresh the page.',
          ),
      );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!bankReady) return;
    try {
      localStorage.setItem(
        KEY,
        JSON.stringify({
          done: savedDone,
          proofs,
          supportUsed,
          drafts,
          completedAt,
          earnedXp,
          practiceLog,
          lastTier: activeTier,
        }),
      );
    } catch {}
  }, [
    bankReady,
    savedDone,
    proofs,
    supportUsed,
    drafts,
    completedAt,
    earnedXp,
    practiceLog,
    activeTier,
  ]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key === 'Enter'
      ) {
        event.preventDefault();
        smartRunRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const today = dateKey(new Date());
  // Only completions with a valid proof count. The saved list alone proves nothing.
  const done = useMemo(
    () => verifiedCompletions(manifest, savedDone, proofs),
    [manifest, savedDone, proofs],
  );
  const recommended = useMemo(
    () => recommendQuestions(problems, done, today),
    [problems, done, today],
  );
  const recent = useMemo(
    () =>
      [...done]
        .reverse()
        .map((id) => ({
          problem: problems.find((x) => x.id === id),
          index: problems.findIndex((x) => x.id === id),
        }))
        .filter((x) => x.problem && x.index >= 0),
    [done, problems],
  );
  const points = useMemo(
    () =>
      done.reduce((sum, id) => {
        const x = manifest.find((q) => q.id === id);
        if (!x) return sum;
        return sum + boundedXp(x, earnedXp[id]);
      }, 0),
    [done, earnedXp, manifest],
  );
  const todayPractice = (
    practiceLog[today] ||
    Object.entries(completedAt)
      .filter(([, day]) => day === today)
      .map(([id]) => id)
  ).filter((id) => done.includes(id));
  const streak = useMemo(() => {
    const days = new Set([
        ...Object.entries(completedAt)
          .filter(([id]) => done.includes(id))
          .map(([, day]) => day),
        ...Object.keys(practiceLog).filter((day) =>
          practiceLog[day]?.some((id) => done.includes(id)),
        ),
      ]),
      cursor = new Date();
    let count = 0;
    if (!days.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (days.has(dateKey(cursor))) {
      count++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [completedAt, practiceLog, done]);

  const activeTierInfo = tiers.find((tier) => tier.id === activeTier);
  const saplingInfo = tiers.find((tier) => tier.id === 'sapling');
  const seedSolvedCount = useMemo(
    () =>
      manifest.filter(
        (entry) => entry.tier === 'seed' && done.includes(entry.id),
      ).length,
    [manifest, done],
  );
  const p = problems[current];
  const code = p ? drafts[p.id] || '' : '',
    independentBonus = p ? Math.round(p.xp / 2) : 0,
    completed = p ? done.includes(p.id) : false,
    support = p ? supportUsed[p.id] : undefined,
    hintOpen = support === 'hint' || support === 'solution',
    solutionOpen = support === 'solution',
    reward = p
      ? solutionOpen
        ? 0
        : hintOpen
          ? p.xp
          : p.xp + independentBonus
      : 0;

  const reset = () => {
    activeRun.current?.abort();
    activeRun.current = null;
    setPythonLoading(false);
    setVerdict('idle');
    setMode(null);
    setResults([]);
    setError('');
    setStaleResults(false);
  };

  const judge = async (next: 'sample' | 'submit') => {
    if (!p) return;
    const run = new AbortController();
    activeRun.current?.abort();
    activeRun.current = run;
    setVerdict('judging');
    setMode(next);
    setResults([]);
    setError('');
    setStaleResults(false);
    try {
      if (!isPythonReady()) {
        setPythonLoading(true);
        await startPython();
        if (run.signal.aborted) return;
        setPythonLoading(false);
      }
      const x = await judgeSubmission(p, code, next, run.signal);
      // The student changed the code or the question while this was running.
      if (run.signal.aborted) return;
      setResults(x.results);
      if (next === 'sample')
        setVerdict(x.accepted ? 'examples_passed' : 'wrong');
      else {
        setVerdict(x.accepted ? 'accepted' : 'wrong');
        if (x.accepted) {
          setPracticeLog((log) => ({
            ...log,
            [today]: [...new Set([...(log[today] || []), p.id])],
          }));
        }
        if (x.accepted && !done.includes(p.id)) {
          setSavedDone((v) => (v.includes(p.id) ? v : [...v, p.id]));
          setProofs((v) => ({ ...v, [p.id]: x.proof ?? '' }));
          setCompletedAt((v) => ({ ...v, [p.id]: today }));
          setEarnedXp((v) => ({ ...v, [p.id]: reward }));
          const bonus = solutionOpen || hintOpen ? 0 : independentBonus;
          setCelebration({ title: p.title, bonus, reward });
          setCelebrate(true);
        }
      }
    } catch (e) {
      if (run.signal.aborted) return;
      setPythonLoading(false);
      setVerdict('wrong');
      setError(
        e instanceof Error
          ? e.message
          : 'Python could not be loaded. Please refresh the page.',
      );
    }
  };

  useEffect(() => {
    smartRunRef.current = () => {
      if (
        !p ||
        help !== null ||
        reporting ||
        celebrate ||
        verdict === 'judging' ||
        !code.trim()
      )
        return;
      void judge(verdict === 'examples_passed' ? 'submit' : 'sample');
    };
  });

  if (!bankReady || (tierLoading && !p))
    return (
      <Loading
        message={loadError || 'Growing the question bank…'}
        failed={!!loadError}
      />
    );

  const selectTier = (nextTier: TierId) => {
    if (nextTier === activeTier) return;
    setActiveTier(nextTier);
    setCelebrate(false);
    setHelp(null);
    setReporting(false);
    reset();
    setTierLoading(true);
    setProblems([]);
    setCurrent(0);
    history.replaceState(null, '', `?tier=${encodeURIComponent(nextTier)}`);
    const seq = ++tierLoadSeq.current;
    loadTierQuestions(nextTier)
      .then((loaded) => {
        if (tierLoadSeq.current !== seq) return;
        setProblems(loaded);
        const picks = recommendQuestions(loaded, done, today);
        const startIndex = picks[0]?.index ?? 0;
        setCurrent(startIndex);
        const chosen = loaded[startIndex];
        if (chosen) {
          history.replaceState(
            null,
            '',
            `?tier=${encodeURIComponent(nextTier)}&question=${encodeURIComponent(chosen.id)}`,
          );
        }
        setTierLoading(false);
      })
      .catch(() => {
        if (tierLoadSeq.current !== seq) return;
        setLoadError(
          'That tier could not be loaded. Please refresh the page.',
        );
        setTierLoading(false);
      });
  };

  const updateCode = (text: string) => {
    if (!p) return;
    setDrafts((x) => ({ ...x, [p.id]: text }));
    activeRun.current?.abort();
    activeRun.current = null;
    setPythonLoading(false);
    setVerdict('idle');
    setMode(null);
    const hasFailure = Boolean(error) || results.some((r) => !r.passed);
    if (hasFailure) {
      setStaleResults(true);
    } else {
      setResults([]);
      setError('');
      setStaleResults(false);
    }
  };
  const clearCode = () => {
    if (!p) return;
    setDrafts((x) => ({ ...x, [p.id]: '' }));
    reset();
  };
  const choose = (index: number) => {
    setCurrent(index);
    const question = problems[index];
    if (question) {
      history.replaceState(
        null,
        '',
        `?tier=${encodeURIComponent(activeTier)}&question=${encodeURIComponent(question.id)}`,
      );
    }
    setCelebrate(false);
    reset();
  };
  const isUnlocked = (kind: Help) =>
    completed || (kind === 'hint' ? hintOpen : solutionOpen);
  const getHelp = async (kind: Help) => {
    if (!p || helpText[p.id]?.[kind]) return;
    setHelpLoading(true);
    try {
      const pack = await loadPack(p);
      setHelpText((v) => ({
        ...v,
        [p.id]: {
          ...v[p.id],
          [kind]:
            kind === 'hint'
              ? { content: pack.hint, review: pack.review ?? undefined }
              : { content: pack.solution },
        },
      }));
    } catch {
      setError('That help item could not be loaded.');
    } finally {
      setHelpLoading(false);
    }
  };
  const openHelp = (kind: Help) => {
    setHelp(kind);
    if (isUnlocked(kind)) void getHelp(kind);
  };
  const unlock = () => {
    if (!p || !help) return;
    if (completed) {
      void getHelp(help);
      return;
    }
    setSupportUsed((used) => ({
      ...used,
      [p.id]:
        help === 'solution' || used[p.id] === 'solution' ? 'solution' : 'hint',
    }));
    void getHelp(help);
  };

  const shownResults = collapseRepeatedRuntimeErrors(results);
  const submitReady = verdict === 'examples_passed';
  const card = (problem: Problem, index: number, complete = false) => (
    <button
      key={problem.id}
      onClick={() => choose(index)}
      className={`flex w-full items-center gap-3 rounded-xl p-3 text-left transition ${index === current ? 'bg-[#173f2b] text-white shadow-md' : 'hover:bg-white'}`}
    >
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-full ${complete ? 'bg-[#dff46c] text-[#173f2b]' : index === current ? 'bg-white/15' : 'bg-[#dfeae2]'}`}
      >
        {complete ? (
          <Check className="size-4" />
        ) : (
          <TierIcon tier={problem.tier} className="size-4" />
        )}
      </span>
      <span>
        <span className="block text-xs font-bold uppercase tracking-wider opacity-60">
          {problem.category}
        </span>
        <span className="text-sm font-extrabold">{problem.title}</span>
      </span>
    </button>
  );

  return (
    <main className="min-h-screen bg-[#f7faf7] text-[#193d2a]">
      <header className="border-b border-[#d8e7dc] bg-white">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-[#dff46c]">
              <Sprout className="size-5" />
            </span>
            <div className="hidden md:block">
              <div className="text-lg font-black tracking-[-.04em]">
                PySprout
              </div>
              <div className="text-[10px] font-bold uppercase tracking-[.14em] text-[#728778]">
                {activeTierInfo?.subtitle || 'Competition practice'}
              </div>
            </div>
            <ModeSwitch active="arena" />
            <div className="ml-1 border-l border-[#e3ece5] pl-2">
              <TierSwitcher
                tiers={tiers}
                active={activeTier}
                onSelect={selectTier}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-4">
            <span className="hidden items-center gap-1.5 text-sm font-bold text-[#765715] sm:flex">
              <Flame className="size-5 fill-[#ffc84b] text-[#e69a17]" />
              {streak} {streak === 1 ? 'day' : 'days'}
            </span>
            <span className="flex items-center gap-1.5 rounded-full bg-[#f0f6f1] px-3 py-2 text-sm font-black">
              <Star className="size-4 fill-[#dff46c]" />
              {points} XP
            </span>
          </div>
        </div>
      </header>
      {!p ? (
        <section className="mx-auto max-w-2xl px-4 py-14 sm:px-7">
          <div className="rounded-[24px] border border-[#d8e7dc] bg-white p-8 text-center shadow-[0_7px_24px_rgba(25,61,42,.05)]">
            <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-[#dff46c]">
              <TierIcon tier={activeTier} className="size-7" />
            </span>
            <p className="mb-1 text-xs font-black uppercase tracking-[.15em] text-[#6d49c9]">
              {activeTierInfo?.subtitle || 'Upcoming tier'}
            </p>
            <h1 className="text-3xl font-black tracking-[-.04em]">
              PySprout {activeTierInfo?.label}
            </h1>
            <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#526b5a]">
              {activeTierInfo?.description}
            </p>
            {activeTierInfo && (
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                <Chip icon={<Star />}>
                  {activeTierInfo.xpBands[0]}–
                  {activeTierInfo.xpBands[activeTierInfo.xpBands.length - 1]} XP
                </Chip>
              </div>
            )}
            <p className="mt-6 text-sm font-bold text-[#718576]">
              No questions are in {activeTierInfo?.label} yet. Add YAML files to{' '}
              <code className="rounded bg-[#edf3ee] px-1.5 py-0.5 text-xs">
                questions/{activeTier}/
              </code>{' '}
              to grow this tier.
            </p>
            <div className="mt-6 flex justify-center">
              <Button
                onClick={() => selectTier(DEFAULT_TIER)}
                className="bg-[#173f2b] font-extrabold text-white"
              >
                <Sprout className="size-4" />
                Back to Seed practice
              </Button>
            </div>
          </div>
        </section>
      ) : (
        <div className="mx-auto grid max-w-[1500px] lg:grid-cols-[275px_minmax(0,1fr)]">
          <aside className="flex min-w-0 flex-col border-[#d8e7dc] bg-[#f1f7f2] p-4 lg:min-h-[calc(100vh-64px)] lg:border-r lg:p-5">
            <div className="w-full">
              <div
                className={`mb-5 rounded-2xl border p-4 ${todayPractice.length >= DAILY_GOAL ? 'border-[#b6d97e] bg-[#f1fadf]' : 'border-[#d8e7dc] bg-white'}`}
              >
                <div className="mb-2 flex justify-between text-sm font-extrabold">
                  <span>
                    {todayPractice.length >= DAILY_GOAL
                      ? 'Daily goal reached!'
                      : 'Daily practice'}
                  </span>
                  <span>
                    {Math.min(todayPractice.length, DAILY_GOAL)}/{DAILY_GOAL}
                  </span>
                </div>
                <Progress
                  value={Math.min(
                    (todayPractice.length / DAILY_GOAL) * 100,
                    100,
                  )}
                  className="h-2 bg-[#e5eee7] [&>div]:bg-[#78c947]"
                />
                <p className="mt-2 text-sm text-[#6b8172]">
                  {todayPractice.length >= DAILY_GOAL
                    ? 'Nice work! Extra still counts.'
                    : `${DAILY_GOAL - todayPractice.length} more for today’s goal`}
                </p>
              </div>
              <p className="mb-2 px-2 text-xs font-black uppercase tracking-[.14em] text-[#718576]">
                Recommended practice
              </p>
              <nav className="grid gap-2 pb-3 sm:grid-cols-2 lg:grid-cols-1">
                {recommended.length ? (
                  recommended
                    .slice(0, 5)
                    .map((x) => card(x.problem, x.index))
                ) : (
                  <p className="rounded-xl bg-white p-4 text-sm font-bold">
                    No recommendations right now. Browse the library for more.
                  </p>
                )}
              </nav>
              <a
                href={`./?page=library&tier=${encodeURIComponent(activeTier)}`}
                className={buttonVariants({
                  variant: 'ghost',
                  className:
                    'mt-2 w-full justify-between text-xs font-extrabold text-[#6d49c9]',
                })}
              >
                Browse question library <ChevronRight className="size-4" />
              </a>
              {activeTier === 'seed' &&
                seedSolvedCount >= 25 &&
                saplingInfo &&
                saplingInfo.count > 0 && (
                  <button
                    type="button"
                    onClick={() => selectTier('sapling')}
                    className="mt-3 flex w-full items-center justify-between rounded-xl border border-[#c8dfa7] bg-[#f4fce6] px-3 py-2.5 text-left text-xs font-extrabold text-[#173f2b] transition hover:border-[#9ec46a]"
                  >
                    <span>Ready for Sapling?</span>
                    <ChevronRight className="size-4" />
                  </button>
                )}
            </div>
            <div className="mt-auto w-full pt-7">
              <div className="mb-4 border-t border-[#d8e7dc]" />
              <p className="mb-2 px-2 text-xs font-black uppercase tracking-[.14em] text-[#718576]">
                Recently completed
              </p>
              <nav className="grid gap-2 pb-2 sm:grid-cols-2 lg:grid-cols-1">
                {recent.length ? (
                  recent.slice(0, 4).map((x) => card(x.problem!, x.index, true))
                ) : (
                  <p className="px-2 py-3 text-sm text-[#819187]">
                    Solved questions will appear here.
                  </p>
                )}
              </nav>
            </div>
          </aside>
          <section className="p-4 sm:p-7 lg:p-9">
            <div className="mx-auto max-w-6xl">
              <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="mb-2 text-xs font-black uppercase tracking-[.15em] text-[#6d49c9]">
                    {p.category} ·{' '}
                    {completed
                      ? `${boundedXp(p, earnedXp[p.id])} XP earned`
                      : solutionOpen
                        ? 'practice only'
                        : `${p.xp} XP`}
                  </p>
                  <h1 className="text-3xl font-black tracking-[-.045em] sm:text-4xl">
                    {p.title}
                  </h1>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Chip icon={<Clock3 />}>
                    {p.limits.timeSeconds}{' '}
                    {p.limits.timeSeconds === 1 ? 'second' : 'seconds'}
                  </Chip>
                  <Chip icon={<HardDrive />}>{p.limits.memoryMb} MB</Chip>
                  <Button
                    variant="outline"
                    onClick={() => openHelp('hint')}
                    className="h-9 bg-[#fffaf0] px-3 text-xs font-extrabold text-[#755815]"
                  >
                    <Lightbulb className="size-4 fill-[#ffd85c]" />
                    Hint
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => openHelp('solution')}
                    className="h-9 bg-[#fff5f0] px-3 text-xs font-extrabold text-[#8a4b32]"
                  >
                    <LockKeyhole className="size-4" />
                    Solution
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Report a problem with this question"
                    title="Report a problem with this question"
                    onClick={() => setReporting(true)}
                    className="size-9 text-[#9aab9f] hover:text-[#526b5a]"
                  >
                    <CircleAlert className="size-4" />
                  </Button>
                </div>
              </div>
              <div className="grid gap-5 xl:grid-cols-[.9fr_1.1fr]">
                <article className="rounded-[20px] border bg-white p-6 shadow-[0_7px_24px_rgba(25,61,42,.05)]">
                  <Info title="Challenge">{p.story}</Info>
                  <Info title="Input">{p.input}</Info>
                  <Info title="Output">{p.output}</Info>
                  <Info title="Things to know">
                    <ul className="list-disc pl-5">
                      {p.thingsToKnow.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </Info>
                  <div className="mt-6 space-y-3">
                    {p.examples.map((x, i) => (
                      <div key={i} className="overflow-hidden rounded-xl border">
                        <div className="border-b bg-[#f3f7f4] px-3 py-2 text-xs font-black uppercase tracking-wider text-[#718576]">
                          Example {i + 1}
                        </div>
                        <div className="grid grid-cols-2">
                          <Sample title="Input" value={x.input} />
                          <Sample title="Output" value={x.output} />
                        </div>
                        {x.explanation && (
                          <p className="border-t bg-[#fbfdfb] px-3 py-2 text-sm leading-5 text-[#6b8172]">
                            {x.explanation}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </article>
                <div className="self-start overflow-hidden rounded-[20px] border border-[#253c31] bg-[#16251e] shadow-[0_15px_45px_rgba(20,52,35,.14)]">
                  <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                    <span className="flex items-center gap-2 text-xs font-bold text-white/60">
                      <Terminal className="size-4" />
                      main.py
                    </span>
                    <span className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!code.trim()}
                        title="Step through this code in the Sandbox, using the first example as input"
                        onClick={() =>
                          openInDebugger(code, {
                            title: p.title,
                            returnTo: `./?tier=${encodeURIComponent(p.tier)}&question=${encodeURIComponent(p.id)}`,
                            examples: p.examples.map((example) => example.input),
                            allowedImports: p.allowedImports ?? [],
                          })
                        }
                        className="text-white/55 hover:bg-white/10 hover:text-white"
                      >
                        <Bug className="size-3.5" />
                        Debug
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={clearCode}
                        className="text-white/55 hover:bg-white/10 hover:text-white"
                      >
                        <RotateCcw className="size-3.5" />
                        Clear
                      </Button>
                    </span>
                  </div>
                  <PythonEditor
                    value={code}
                    onChange={updateCode}
                    onRunShortcut={() => smartRunRef.current()}
                  />
                  <div className="border-t border-white/10 bg-black/15 p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-black uppercase tracking-[.15em] text-white/50">
                        <span>Results</span>
                        {staleResults && (
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold normal-case tracking-normal text-white/55">
                            Edited
                          </span>
                        )}
                      </span>
                      <span className="rounded-md bg-white/5 px-2 py-1 text-xs font-bold text-white/50">
                        Python {__PYTHON_VERSION__}
                      </span>
                    </div>
                    {verdict === 'idle' && results.length === 0 && !error && (
                      <p className="mb-4 text-sm text-white/45">
                        Press {SHORTCUT_LABEL} to run the examples, then press{' '}
                        {SHORTCUT_LABEL} again to submit once they pass.
                      </p>
                    )}
                    {verdict === 'judging' && (
                      <Status>
                        {pythonLoading
                          ? 'Starting Python…'
                          : mode === 'sample'
                            ? 'Running the examples…'
                            : 'Checking your submission…'}
                      </Status>
                    )}
                    {error && (
                      <div className="mb-4 rounded-xl bg-[#51271f] p-3 text-xs font-bold text-[#ffb4a8]">
                        {error}
                      </div>
                    )}
                    {results.length > 0 && (
                      <div className="mb-4 overflow-hidden rounded-xl border border-white/10">
                        {shownResults.map((r, i) => (
                          <div
                            key={i}
                            className="border-b border-white/10 px-3 py-2 last:border-0"
                          >
                            <div className="flex justify-between">
                              <span className="flex items-center gap-2 text-xs font-bold text-white/70">
                                {r.visible ? (
                                  <Eye className="size-3.5" />
                                ) : (
                                  <EyeOff className="size-3.5" />
                                )}
                                {r.visible ? `Example ${i + 1}` : 'Hidden test'}
                              </span>
                              <span
                                className={`text-xs font-black capitalize ${r.passed ? 'text-[#dff46c]' : 'text-[#ff8d7c]'}`}
                              >
                                {r.passed
                                  ? 'Passed'
                                  : r.verdict.replaceAll('_', ' ')}
                              </span>
                            </div>
                            {!r.passed && (
                              <div className="mt-2 rounded-lg bg-black/20 p-3 text-xs leading-5 text-[#ffb4a8]">
                                <p className="font-bold">
                                  {r.message ||
                                    'Your output did not match the expected answer.'}
                                </p>
                                {r.visible && r.verdict === 'wrong_answer' && (
                                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                                    <ResultValue
                                      label="Input"
                                      value={r.stdin || ''}
                                    />
                                    <ResultValue
                                      label="Expected"
                                      value={r.expected || ''}
                                    />
                                    <ResultValue
                                      label="Your output"
                                      value={r.stdout || '(nothing printed)'}
                                    />
                                  </div>
                                )}
                                {(r.verdict === 'time_limit' ||
                                  r.verdict === 'memory_limit') &&
                                  mode === 'sample' &&
                                  results.length < p.examples.length && (
                                    <p className="mt-1 text-white/55">
                                      The other examples were not run. Fix this
                                      first.
                                    </p>
                                  )}
                                {r.verdict === 'runtime_error' &&
                                  results.length > shownResults.length && (
                                    <p className="mt-1 text-white/55">
                                      This error stopped the other examples too.
                                    </p>
                                  )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {verdict === 'examples_passed' && (
                      <Status>
                        All the examples passed. Press {SHORTCUT_LABEL} or click
                        Submit to check your answer.
                      </Status>
                    )}
                    {verdict === 'accepted' && (
                      <div className="mb-4 rounded-xl bg-[#dff46c] p-3 text-sm font-black text-[#173f2b]">
                        Accepted! All tests passed.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <Button
                        onClick={() => judge('sample')}
                        disabled={verdict === 'judging' || !code.trim()}
                        variant="outline"
                        className="h-11 border-white/15 bg-white/5 font-extrabold text-white hover:bg-white/10 hover:text-white"
                      >
                        <Play className="size-4" />
                        <span>Run examples</span>
                        {!submitReady && (
                          <kbd className="ml-1 hidden rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white/75 sm:inline">
                            {SHORTCUT_LABEL}
                          </kbd>
                        )}
                      </Button>
                      <Button
                        onClick={() => judge('submit')}
                        disabled={verdict === 'judging' || !code.trim()}
                        className="h-11 bg-[#dff46c] font-black text-[#173f2b] hover:bg-[#e9fa8c]"
                      >
                        <Send className="size-4" />
                        <span>Submit</span>
                        {submitReady && (
                          <kbd className="ml-1 hidden rounded bg-[#173f2b]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#173f2b] sm:inline">
                            {SHORTCUT_LABEL}
                          </kbd>
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}
      {p && (
        <>
          <Dialog
            open={help !== null}
            onOpenChange={(x) => !x && setHelp(null)}
          >
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-xl font-black text-[#173f2b]">
                  {help === 'hint' ? (
                    <Lightbulb className="size-5 fill-[#ffd85c]" />
                  ) : (
                    <LockKeyhole className="size-5" />
                  )}
                  {help === 'hint' ? 'Problem hint' : 'Complete solution'}
                </DialogTitle>
                <DialogDescription>
                  {completed
                    ? 'You have already completed this problem, so help is now free to review.'
                    : help === 'hint'
                      ? hintOpen
                        ? 'Here is a nudge in the right direction.'
                        : `Want a nudge in the right direction? You can still earn ${p.xp} XP after opening the hint.`
                      : solutionOpen
                        ? 'Here is one way to solve the problem.'
                        : 'Opening the complete solution makes this problem practice-only, with no XP. You can try a similar problem next.'}
                </DialogDescription>
              </DialogHeader>
              {help && isUnlocked(help) ? (
                <div className="rounded-xl bg-[#f4f8f4] p-4">
                  {helpLoading ? (
                    <p>Opening…</p>
                  ) : help === 'hint' ? (
                    <div className="space-y-4">
                      <p className="text-sm leading-6">
                        {helpText[p.id]?.hint?.content}
                      </p>
                      {helpText[p.id]?.hint?.review && (
                        <a
                          href={helpText[p.id]?.hint?.review?.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between rounded-lg border bg-white px-3 py-2 text-sm font-bold text-[#5c3daf] hover:border-[#9f8ad5]"
                        >
                          {helpText[p.id]?.hint?.review?.label}
                          <ExternalLink className="size-4" />
                        </a>
                      )}
                    </div>
                  ) : (
                    <pre className="whitespace-pre-wrap rounded-lg bg-[#17261f] p-4 font-mono text-xs leading-6 text-[#e7f7ea]">
                      {helpText[p.id]?.solution?.content}
                    </pre>
                  )}
                </div>
              ) : (
                <DialogFooter>
                  <Button variant="outline" onClick={() => setHelp(null)}>
                    Not yet
                  </Button>
                  <Button onClick={unlock} className="bg-[#173f2b] text-white">
                    Unlock
                  </Button>
                </DialogFooter>
              )}
            </DialogContent>
          </Dialog>
          <Dialog open={reporting} onOpenChange={setReporting}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle className="text-xl font-black text-[#173f2b]">
                  Report this question
                </DialogTitle>
                <DialogDescription>
                  Use this when something is actually wrong with {p.title}, such
                  as a mistake in an example or test, or instructions that
                  contradict themselves. If you are stuck, try the hint instead.
                </DialogDescription>
              </DialogHeader>
              <p className="text-sm leading-6 text-[#526b5a]">
                Reports are public issues on GitHub, and you will need a free
                GitHub account. Please do not include your name or other
                personal details.
              </p>
              <DialogFooter>
                <a
                  href={reportUrl(p)}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({
                    className: 'h-9 bg-[#173f2b] px-3 font-extrabold text-white',
                  })}
                >
                  Report on GitHub
                  <ExternalLink className="size-4" />
                </a>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog open={celebrate} onOpenChange={setCelebrate}>
            <DialogContent className="overflow-hidden border-[#b6d97e] bg-[#fbfff4] text-center sm:max-w-lg">
              <div className="confetti" aria-hidden>
                {Array.from({ length: 22 }).map((_, i) => (
                  <i
                    key={i}
                    style={{
                      left: `${(i * 37) % 100}%`,
                      animationDelay: `${(i % 7) * 0.08}s`,
                      backgroundColor: [
                        '#dff46c',
                        '#6d49c9',
                        '#ffbf45',
                        '#78c947',
                        '#ff806d',
                      ][i % 5],
                    }}
                  />
                ))}
              </div>
              <DialogHeader className="items-center">
                <span className="mb-2 grid size-20 place-items-center rounded-full bg-[#dff46c]">
                  <Trophy className="size-10" />
                </span>
                <DialogTitle className="text-3xl font-black">
                  Puzzle solved!
                </DialogTitle>
                <DialogDescription className="text-base font-bold">
                  {celebration?.title} passed every test.
                </DialogDescription>
              </DialogHeader>
              <div className="my-2 rounded-2xl border bg-white p-5">
                <p className="text-xs font-black uppercase tracking-[.15em] text-[#6d49c9]">
                  XP gained
                </p>
                <p className="text-5xl font-black">
                  +{celebration?.reward || 0}
                </p>
                {celebration && celebration.bonus > 0 && (
                  <p className="mt-1.5 text-sm font-bold text-[#6d49c9]">
                    Includes +{celebration.bonus} XP no-hint bonus!
                  </p>
                )}
                {todayPractice.length >= DAILY_GOAL && (
                  <p className="mt-2 flex items-center justify-center gap-2 font-extrabold text-[#58852e]">
                    <PartyPopper className="size-4" />
                    Daily goal reached!
                  </p>
                )}
              </div>
              {recommended.length > 0 && (
                <div>
                  <p className="mb-3 text-xs font-black uppercase tracking-[.14em]">
                    Try another question
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {recommended
                      .filter((x) => x.problem.id !== p.id)
                      .slice(0, 2)
                      .map((x) => (
                        <Button
                          key={x.problem.id}
                          variant="outline"
                          onClick={() => choose(x.index)}
                          className="justify-between"
                        >
                          {x.problem.title}
                          <ChevronRight className="size-4" />
                        </Button>
                      ))}
                  </div>
                </div>
              )}
              <DialogFooter>
                <Button
                  onClick={() => setCelebrate(false)}
                  className="w-full bg-[#173f2b] text-white"
                >
                  Keep going
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </main>
  );
}
const Info = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-5 first:mt-0">
    <h2 className="mb-2 text-xs font-black uppercase tracking-[.13em] text-[#6d49c9]">
      {title}
    </h2>
    <div className="text-sm leading-6 text-[#526b5a]">{children}</div>
  </section>
);
const Sample = ({ title, value }: { title: string; value: string }) => (
  <div className="border-r last:border-r-0">
    <div className="border-b px-3 py-1.5 text-xs font-bold uppercase text-[#819187]">
      {title}
    </div>
    <pre className="p-3 font-mono text-sm">{value || '(nothing)'}</pre>
  </div>
);
const Chip = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <span className="flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-bold [&_svg]:size-4 [&_svg]:text-[#6d49c9]">
    {icon}
    {children}
  </span>
);
const Status = ({ children }: { children: ReactNode }) => (
  <div className="mb-4 rounded-xl bg-white/5 p-3 text-sm font-bold text-[#dff46c]">
    {children}
  </div>
);
const Loading = ({ message, failed }: { message: string; failed: boolean }) => (
  <main className="grid min-h-screen place-items-center bg-[#f7faf7] p-6 text-center text-[#193d2a]">
    <div>
      <span
        className={`mx-auto mb-4 grid size-14 place-items-center rounded-2xl ${failed ? 'bg-[#ffe0d9]' : 'bg-[#dff46c]'}`}
      >
        <Sprout />
      </span>
      <p className="max-w-sm font-extrabold">{message}</p>
    </div>
  </main>
);
const reportUrl = (problem: Problem) => {
  const params = new URLSearchParams({
    title: `Problem with question: ${problem.title} (${problem.id})`,
    body: `**Question:** ${problem.title} (\`${problem.tier}/${problem.id}\`)\n\n**What is wrong?**\n\n`,
  });
  return `https://github.com/MrWardKKHS/pysprout/issues/new?${params}`;
};
const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const ResultValue = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0 rounded-md bg-black/20 p-2">
    <span className="block font-sans text-xs font-bold uppercase tracking-wide text-white/45">
      {label}
    </span>
    <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-white/75">
      {value}
    </pre>
  </div>
);

const collapseRepeatedRuntimeErrors = (results: Result[]) =>
  results.filter(
    (result, index) =>
      index === 0 ||
      result.verdict !== 'runtime_error' ||
      result.message !== results[0]?.message,
  );

function recommendQuestions(
  problems: Problem[],
  done: string[],
  today: string,
) {
  const indexed = problems.map((problem, index) => ({ problem, index }));
  const unseen = seededShuffle(
    indexed.filter(({ problem }) => !done.includes(problem.id)),
    today,
  ).sort((a, b) => a.problem.xp - b.problem.xp);

  const result: typeof indexed = [];
  while (result.length < 5 && unseen.length) {
    const preferred = unseen.findIndex(
      ({ problem }) =>
        !result.length ||
        result[result.length - 1].problem.category !== problem.category,
    );
    const next = unseen.splice(preferred >= 0 ? preferred : 0, 1)[0];
    if (next) result.push(next);
  }
  return result;
}

function seededShuffle<T>(items: T[], seed: string) {
  const copy = [...items];
  let state = 2166136261;
  for (let index = 0; index < seed.length; index++)
    state = (state * 31 + seed.charCodeAt(index)) >>> 0;
  for (let index = copy.length - 1; index > 0; index--) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const swap = state % (index + 1);
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}
