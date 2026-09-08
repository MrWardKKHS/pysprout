'use client';
import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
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
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type Example = { input: string; output: string; explanation?: string };
type Problem = {
  id: string;
  version: number;
  title: string;
  category: string;
  story: string;
  input: string;
  output: string;
  thingsToKnow: string[];
  examples: Example[];
  xp: number;
  limits: { timeSeconds: number; memoryMb: number };
};
type Result = {
  verdict: string;
  passed: boolean;
  time_ms: number;
  memory_kb: number;
  stdout: string;
  stderr: string;
  visible: boolean;
  message?: string;
};
type Verdict = 'idle' | 'judging' | 'examples_passed' | 'accepted' | 'wrong';
type Help = 'hint' | 'solution';
const KEY = 'pysprout-state-v3',
  GOAL = 200;

export default function Home() {
  const [problems, setProblems] = useState<Problem[]>([]),
    [loadError, setLoadError] = useState(''),
    [current, setCurrent] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({}),
    [done, setDone] = useState<string[]>([]),
    [penalties, setPenalties] = useState<Record<string, number>>({}),
    [completedAt, setCompletedAt] = useState<Record<string, string>>({}),
    [ready, setReady] = useState(false);
  const [help, setHelp] = useState<Help | null>(null),
    [helpText, setHelpText] = useState<
      Record<string, Partial<Record<Help, string>>>
    >({}),
    [helpLoading, setHelpLoading] = useState(false);
  const [verdict, setVerdict] = useState<Verdict>('idle'),
    [mode, setMode] = useState<'sample' | 'submit' | null>(null),
    [results, setResults] = useState<Result[]>([]),
    [error, setError] = useState('');
  const [celebrate, setCelebrate] = useState(false),
    [celebration, setCelebration] = useState<{
      title: string;
      reward: number;
    } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`http://${location.hostname}:8789/questions`)
      .then(async (r) => {
        const x = (await r.json()) as Problem[] | { error?: string };
        if (!r.ok) throw Error(!Array.isArray(x) ? x.error : undefined);
        if (live) {
          const loaded = x as Problem[];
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
            'The question bank is unavailable. Please ask your teacher to restart the app.',
          ),
      );
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || '{}');
      if (Array.isArray(s.done)) setDone(s.done);
      if (s.penalties) setPenalties(s.penalties);
      if (s.drafts) setDrafts(s.drafts);
      if (s.completedAt) setCompletedAt(s.completedAt);
    } catch {}
    setReady(true);
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (ready)
      localStorage.setItem(
        KEY,
        JSON.stringify({ done, penalties, drafts, completedAt }),
      );
  }, [ready, done, penalties, drafts, completedAt]);
  const p = problems[current];
  const upcoming = useMemo(
    () =>
      problems
        .map((problem, index) => ({ problem, index }))
        .filter((x) => !done.includes(x.problem.id)),
    [problems, done],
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
        return sum + (x ? Math.max(0, x.xp - (penalties[id] || 0)) : 0);
      }, 0),
    [done, penalties, problems],
  );
  const today = dateKey(new Date()),
    dailyPoints = done.reduce(
      (sum, id) =>
        completedAt[id] === today
          ? sum +
            Math.max(
              0,
              (problems.find((x) => x.id === id)?.xp || 0) -
                (penalties[id] || 0),
            )
          : sum,
      0,
    );
  const streak = useMemo(() => {
    const days = new Set(Object.values(completedAt)),
      cursor = new Date();
    let count = 0;
    if (!days.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (days.has(dateKey(cursor))) {
      count++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [completedAt]);
  if (!p)
    return (
      <Loading
        message={loadError || 'Growing the question bank…'}
        failed={!!loadError}
      />
    );
  const code = drafts[p.id] || '',
    penalty = penalties[p.id] || 0,
    reward = Math.max(0, p.xp - penalty),
    hintOpen = penalty >= p.xp / 2,
    solutionOpen = penalty >= p.xp;
  const reset = () => {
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
    setCelebrate(false);
    reset();
  };
  const isUnlocked = (kind: Help) =>
    kind === 'hint' ? hintOpen : solutionOpen;
  const getHelp = async (kind: Help) => {
    if (helpText[p.id]?.[kind]) return;
    setHelpLoading(true);
    try {
      const r = await fetch(
          `http://${location.hostname}:8789/help?question=${encodeURIComponent(p.id)}&kind=${kind}`,
        ),
        x = (await r.json()) as { error?: string; content?: string };
      if (!r.ok) throw Error(x.error);
      setHelpText((v) => ({ ...v, [p.id]: { ...v[p.id], [kind]: x.content } }));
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
    setPenalties((x) => ({
      ...x,
      [p.id]: help === 'hint' ? Math.max(x[p.id] || 0, p.xp / 2) : p.xp,
    }));
    void getHelp(help);
  };
  const tab = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const a = e.currentTarget,
      s = a.selectionStart,
      n = a.selectionEnd;
    updateCode(code.slice(0, s) + '    ' + code.slice(n));
    requestAnimationFrame(() => a.setSelectionRange(s + 4, s + 4));
  };
  const judge = async (next: 'sample' | 'submit') => {
    setVerdict('judging');
    setMode(next);
    setResults([]);
    setError('');
    try {
      const r = await fetch(`http://${location.hostname}:8789/judge`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ problem: p.id, code, mode: next }),
        }),
        x = (await r.json()) as {
          error?: string;
          accepted: boolean;
          results: Result[];
        };
      if (!r.ok) throw Error(x.error || 'Your code could not be checked');
      setResults(x.results);
      if (next === 'sample')
        setVerdict(x.accepted ? 'examples_passed' : 'wrong');
      else {
        setVerdict(x.accepted ? 'accepted' : 'wrong');
        if (x.accepted && !done.includes(p.id)) {
          setDone((v) => [...v, p.id]);
          setCompletedAt((v) => ({ ...v, [p.id]: today }));
          setCelebration({ title: p.title, reward });
          setCelebrate(true);
        }
      }
    } catch (e) {
      setVerdict('wrong');
      setError(e instanceof Error ? e.message : 'The judge is unavailable');
    }
  };
  const card = (problem: Problem, index: number, complete = false) => (
    <button
      key={problem.id}
      onClick={() => choose(index)}
      className={`flex w-full min-w-52 items-center gap-3 rounded-xl p-3 text-left transition lg:min-w-0 ${index === current ? 'bg-[#173f2b] text-white shadow-md' : 'hover:bg-white'}`}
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
        <span className="block text-[10px] font-bold uppercase tracking-wider opacity-55">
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
              {streak} day streak
            </span>
            <span className="flex items-center gap-1.5 rounded-full bg-[#f0f6f1] px-3 py-2 text-sm font-black">
              <Star className="size-4 fill-[#dff46c]" />
              {points} pts
            </span>
            <span className="grid size-9 place-items-center rounded-full bg-[#6d49c9] font-black text-white">
              M
            </span>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1500px] lg:grid-cols-[275px_minmax(0,1fr)]">
        <aside className="flex border-[#d8e7dc] bg-[#f1f7f2] p-4 lg:min-h-[calc(100vh-64px)] lg:flex-col lg:border-r lg:p-5">
          <div className="w-full">
            <div
              className={`mb-5 rounded-2xl border p-4 ${dailyPoints >= GOAL ? 'border-[#b6d97e] bg-[#f1fadf]' : 'border-[#d8e7dc] bg-white'}`}
            >
              <div className="mb-2 flex justify-between text-sm font-extrabold">
                <span>
                  {dailyPoints >= GOAL ? 'Daily goal reached!' : 'Daily goal'}
                </span>
                <span>
                  {Math.min(dailyPoints, GOAL)}/{GOAL} XP
                </span>
              </div>
              <Progress
                value={Math.min((dailyPoints / GOAL) * 100, 100)}
                className="h-2 bg-[#e5eee7] [&>div]:bg-[#78c947]"
              />
              <p className="mt-2 text-xs text-[#6b8172]">
                {dailyPoints >= GOAL
                  ? `${dailyPoints - GOAL} bonus XP earned — keep going!`
                  : `${GOAL - dailyPoints} XP to reach today’s goal`}
              </p>
            </div>
            <p className="mb-2 px-2 text-[10px] font-black uppercase tracking-[.16em] text-[#718576]">
              Upcoming questions
            </p>
            <nav className="flex gap-2 overflow-x-auto pb-3 lg:flex-col">
              {upcoming.length ? (
                upcoming.slice(0, 5).map((x) => card(x.problem, x.index))
              ) : (
                <p className="rounded-xl bg-white p-4 text-sm font-bold">
                  You completed the whole set!
                </p>
              )}
            </nav>
            <Button
              asChild
              variant="ghost"
              className="mt-2 w-full justify-between text-xs font-extrabold text-[#6d49c9]"
            >
              <Link href="/library">
                Browse question library <ChevronRight className="size-4" />
              </Link>
            </Button>
          </div>
          <div className="mt-auto w-full pt-7">
            <div className="mb-4 border-t border-[#d8e7dc]" />
            <p className="mb-2 px-2 text-[10px] font-black uppercase tracking-[.16em] text-[#718576]">
              Recently completed
            </p>
            <nav className="flex gap-2 overflow-x-auto pb-2 lg:flex-col">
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
                  Practice problem · up to {reward} points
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
                      <div className="border-b bg-[#f3f7f4] px-3 py-2 text-[10px] font-black uppercase tracking-wider text-[#718576]">
                        Example {i + 1}
                      </div>
                      <div className="grid grid-cols-2">
                        <Sample title="Input" value={x.input} />
                        <Sample title="Output" value={x.output} />
                      </div>
                      {x.explanation && (
                        <p className="border-t bg-[#fbfdfb] px-3 py-2 text-xs text-[#6b8172]">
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
                <div className="relative min-h-64">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-y-0 left-0 z-10 w-11 border-r border-white/8 bg-black/10 py-5 text-right font-mono text-[14px] leading-7 text-white/25"
                  >
                    {code.split('\n').map((_, i) => (
                      <div key={i} className="pr-3">
                        {i + 1}
                      </div>
                    ))}
                  </div>
                  <Textarea
                    aria-label="Python solution"
                    placeholder="# Write your Python here"
                    spellCheck={false}
                    value={code}
                    onKeyDown={tab}
                    onChange={(e) => updateCode(e.target.value)}
                    className="min-h-64 resize-none rounded-none border-0 bg-transparent py-5 pl-14 pr-5 font-mono text-[14px] leading-7 text-[#e7f7ea] placeholder:text-white/25 shadow-none focus-visible:ring-0"
                  />
                </div>
                <div className="border-t border-white/10 bg-black/15 p-4">
                  <div className="mb-3 flex justify-between">
                    <span className="text-[10px] font-black uppercase tracking-[.15em] text-white/40">
                      Results
                    </span>
                    <span className="rounded-md bg-white/5 px-2 py-1 text-[10px] font-bold text-white/45">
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
                      {mode === 'sample'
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
                      {results.map((r, i) => (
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
                            <div className="mt-2 rounded-lg bg-black/20 p-2 font-mono text-[11px] leading-5 text-[#ffb4a8]">
                              {r.message ||
                                'Your output did not match the expected answer.'}
                              {r.visible && r.stdout && (
                                <div className="mt-1 text-white/50">
                                  Your output: {r.stdout}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {verdict === 'examples_passed' && (
                    <Status>
                      Both examples passed. Your code is ready to submit.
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
              {help === 'hint'
                ? hintOpen
                  ? 'Here is a nudge in the right direction.'
                  : `Unlocking this hint reduces this problem’s reward from ${p.xp} XP to ${p.xp / 2} XP.`
                : solutionOpen
                  ? 'Here is one way to solve the problem.'
                  : 'Unlocking the complete solution reduces this problem’s reward to 0 XP.'}
            </DialogDescription>
          </DialogHeader>
          {help && isUnlocked(help) ? (
            <div className="rounded-xl bg-[#f4f8f4] p-4">
              {helpLoading ? (
                <p>Opening…</p>
              ) : help === 'hint' ? (
                <p className="text-sm leading-6">{helpText[p.id]?.hint}</p>
              ) : (
                <pre className="whitespace-pre-wrap rounded-lg bg-[#17261f] p-4 font-mono text-xs leading-6 text-[#e7f7ea]">
                  {helpText[p.id]?.solution}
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
            {dailyPoints >= GOAL && (
              <p className="mt-2 flex items-center justify-center gap-2 font-extrabold text-[#58852e]">
                <PartyPopper className="size-4" />
                Daily goal reached!
              </p>
            )}
          </div>
          {upcoming.length > 0 && (
            <div>
              <p className="mb-3 text-xs font-black uppercase tracking-[.14em]">
                Try another question
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {upcoming.slice(0, 2).map((x) => (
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
    <div className="border-b px-3 py-1.5 text-[10px] font-bold uppercase text-[#819187]">
      {title}
    </div>
    <pre className="p-3 font-mono text-sm">{value}</pre>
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
const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
