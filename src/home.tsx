import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Check,
  ChevronRight,
  Clock3,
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
  CircleAlert,
  ExternalLink,
} from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { PythonEditor } from '@/components/python-editor';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  boundedXp,
  isPythonReady,
  judgeSubmission,
  loadPack,
  startPython,
  verifiedCompletions,
  type Example,
  type Limits,
  type Result,
} from '@/lib/judge';

type Problem = {
  id: string;
  revision: string;
  proofCommitment: string;
  title: string;
  category: string;
  story: string;
  input: string;
  output: string;
  thingsToKnow: string[];
  examples: Example[];
  xp: number;
  limits: Limits;
};
type Verdict = 'idle' | 'judging' | 'examples_passed' | 'accepted' | 'wrong';
type Help = 'hint' | 'solution';
type HelpItem = { content?: string; review?: { label: string; url: string } };
const KEY = 'pysprout-state-v3',
  DAILY_GOAL = 3;
type PracticeLog = Record<string, string[]>;

export default function Home() {
  const [problems, setProblems] = useState<Problem[]>([]),
    [loadError, setLoadError] = useState(''),
    [current, setCurrent] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({}),
    [savedDone, setSavedDone] = useState<string[]>([]),
    [proofs, setProofs] = useState<Record<string, string>>({}),
    [supportUsed, setSupportUsed] = useState<Record<string, Help>>({}),
    [completedAt, setCompletedAt] = useState<Record<string, string>>({}),
    [earnedXp, setEarnedXp] = useState<Record<string, number>>({}),
    [practiceLog, setPracticeLog] = useState<PracticeLog>({}),
    [ready, setReady] = useState(false);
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
    [error, setError] = useState('');
  const [celebrate, setCelebrate] = useState(false),
    [celebration, setCelebration] = useState<{
      title: string;
      reward: number;
    } | null>(null);
  const activeRun = useRef<AbortController | null>(null);
  useEffect(() => {
    let live = true;
    // Load Python early so the first run is not the one that waits for it.
    startPython().catch(() => {});
    fetch('bank/questions.json')
      .then(async (r) => {
        if (!r.ok) throw Error();
        const loaded = (await r.json()) as Problem[];
        if (live) {
          setProblems(loaded);
          const requested = new URLSearchParams(location.search).get(
            'question',
          );
          const requestedIndex = loaded.findIndex(
            (problem) => problem.id === requested,
          );
          if (requestedIndex >= 0) setCurrent(requestedIndex);
        }
      })
      .catch(
        () =>
          live &&
          setLoadError(
            'The question bank could not be loaded. Please refresh the page.',
          ),
      );
    const restoreState = window.setTimeout(() => {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) || '{}');
        if (Array.isArray(s.done)) setSavedDone(s.done);
        if (s.proofs) setProofs(s.proofs);
        if (s.supportUsed) setSupportUsed(s.supportUsed);
        if (s.drafts) setDrafts(s.drafts);
        if (s.completedAt) setCompletedAt(s.completedAt);
        if (s.earnedXp) setEarnedXp(s.earnedXp);
        if (s.practiceLog) setPracticeLog(s.practiceLog);
      } catch {}
      setReady(true);
    }, 0);
    return () => {
      live = false;
      window.clearTimeout(restoreState);
    };
  }, []);
  useEffect(() => {
    if (ready) {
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
          }),
        );
      } catch {}
    }
  }, [
    ready,
    savedDone,
    proofs,
    supportUsed,
    drafts,
    completedAt,
    earnedXp,
    practiceLog,
  ]);
  const p = problems[current];
  const today = dateKey(new Date());
  // Only completions with a valid proof count. The saved list alone proves nothing.
  const done = useMemo(
    () => verifiedCompletions(problems, savedDone, proofs),
    [problems, savedDone, proofs],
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
        const x = problems.find((q) => q.id === id);
        if (!x) return sum;
        return (
          sum + boundedXp(x, earnedXp[id])
        );
      }, 0),
    [done, earnedXp, problems],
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
  if (!p)
    return (
      <Loading
        message={loadError || 'Growing the question bank…'}
        failed={!!loadError}
      />
    );
  const code = drafts[p.id] || '',
    independentBonus = Math.round(p.xp / 2),
    completed = done.includes(p.id),
    support = supportUsed[p.id],
    hintOpen = support === 'hint' || support === 'solution',
    solutionOpen = support === 'solution',
    reward = solutionOpen ? 0 : hintOpen ? p.xp : p.xp + independentBonus;
  const reset = () => {
    activeRun.current?.abort();
    activeRun.current = null;
    setPythonLoading(false);
    setVerdict('idle');
    setMode(null);
    setResults([]);
    setError('');
  };
  const updateCode = (text: string) => {
    setDrafts((x) => ({ ...x, [p.id]: text }));
    reset();
  };
  const choose = (index: number) => {
    setCurrent(index);
    const question = problems[index];
    if (question)
      history.replaceState(null, '', `?question=${encodeURIComponent(question.id)}`);
    setCelebrate(false);
    reset();
  };
  const isUnlocked = (kind: Help) =>
    completed || (kind === 'hint' ? hintOpen : solutionOpen);
  const getHelp = async (kind: Help) => {
    if (helpText[p.id]?.[kind]) return;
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
    if (!help) return;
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
  const judge = async (next: 'sample' | 'submit') => {
    const run = new AbortController();
    activeRun.current?.abort();
    activeRun.current = run;
    setVerdict('judging');
    setMode(next);
    setResults([]);
    setError('');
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
          setCelebration({ title: p.title, reward });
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
  const shownResults = collapseRepeatedRuntimeErrors(results);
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
          <Sprout className="size-4" />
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
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-[#dff46c]">
              <Sprout className="size-5" />
            </span>
            <div>
              <div className="text-lg font-black tracking-[-.04em]">
                PySprout Arena
              </div>
              <div className="text-[10px] font-bold uppercase tracking-[.14em] text-[#728778]">
                Competition practice
              </div>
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
                  ? 'Nice work. Extra practice still counts.'
                  : `${DAILY_GOAL - todayPractice.length} ${DAILY_GOAL - todayPractice.length === 1 ? 'question' : 'questions'} to reach today’s goal`}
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
              href="./?page=library"
              className={buttonVariants({
                variant: 'ghost',
                className:
                  'mt-2 w-full justify-between text-xs font-extrabold text-[#6d49c9]',
              })}
            >
              Browse question library <ChevronRight className="size-4" />
            </a>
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
                  Practice problem · {completed
                    ? `${boundedXp(p, earnedXp[p.id])} XP earned`
                    : solutionOpen
                      ? 'practice only'
                      : hintOpen
                        ? `${p.xp} XP available`
                        : `${p.xp} XP + ${independentBonus} bonus`}
                </p>
                <h1 className="text-3xl font-black tracking-[-.045em] sm:text-4xl">
                  {p.title}
                </h1>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Chip icon={<Clock3 />}>{p.limits.timeSeconds} seconds</Chip>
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
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => updateCode('')}
                    className="text-white/55 hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="size-3.5" />
                    Clear
                  </Button>
                </div>
                <PythonEditor value={code} onChange={updateCode} />
                <div className="border-t border-white/10 bg-black/15 p-4">
                  <div className="mb-3 flex justify-between">
                    <span className="text-xs font-black uppercase tracking-[.15em] text-white/50">
                      Results
                    </span>
                    <span className="rounded-md bg-white/5 px-2 py-1 text-xs font-bold text-white/50">
                      Python 3
                    </span>
                  </div>
                  {verdict === 'idle' && (
                    <p className="mb-4 text-sm text-white/45">
                      Run the examples while you work. Submit when you want your
                      answer checked completely.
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
                                  <ResultValue label="Input" value={r.stdin || ''} />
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
                      All the examples passed. Your code is ready to submit.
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
                      Run examples
                    </Button>
                    <Button
                      onClick={() => judge('submit')}
                      disabled={verdict === 'judging' || !code.trim()}
                      className="h-11 bg-[#dff46c] font-black text-[#173f2b] hover:bg-[#e9fa8c]"
                    >
                      <Send className="size-4" />
                      Submit
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
      <Dialog open={help !== null} onOpenChange={(x) => !x && setHelp(null)}>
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
                    : `You can still earn ${p.xp} XP after opening the hint. The ${independentBonus} XP independent bonus will no longer apply.`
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
              Use this when something is actually wrong with {p.title}, such as a
              mistake in an example or test, or instructions that contradict
              themselves. If you are stuck, try the hint instead.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm leading-6 text-[#526b5a]">
            Reports are public issues on GitHub, and you will need a free GitHub
            account. Please do not include your name or other personal details.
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
            <p className="text-5xl font-black">+{celebration?.reward || 0}</p>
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
    body: `**Question:** ${problem.title} (\`${problem.id}\`)\n\n**What is wrong?**\n\n`,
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

