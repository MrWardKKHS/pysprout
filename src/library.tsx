import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Search, Sprout, Star } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { ModeSwitch } from '@/components/mode-switch';
import { TierIcon, TierSwitcher } from '@/components/tier-switcher';
import {
  loadTierQuestions,
  loadTiersIndex,
  type Problem,
  type TierSummary,
} from '@/lib/bank';
import { boundedXp, verifiedCompletions } from '@/lib/judge';
import { DEFAULT_TIER, type TierId } from '@/lib/tiers';

type View = 'available' | 'completed' | 'all';
type Help = 'hint' | 'solution';

const STORAGE_KEY = 'pysprout-state-v3';
type SavedLibraryState = {
  done?: string[];
  proofs?: Record<string, string>;
  earnedXp?: Record<string, number>;
  supportUsed?: Record<string, Help>;
  lastTier?: string;
};

function readSavedLibraryState(): SavedLibraryState {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_KEY) || '{}',
    ) as SavedLibraryState;
  } catch {
    return {};
  }
}

export default function Library() {
  const [initialSaved] = useState<SavedLibraryState>(readSavedLibraryState);
  const [tiers, setTiers] = useState<TierSummary[]>([]);
  const [activeTier, setActiveTier] = useState<TierId>(DEFAULT_TIER);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [savedDone] = useState<string[]>(() =>
    Array.isArray(initialSaved.done) ? initialSaved.done : [],
  );
  const [proofs] = useState<Record<string, string>>(
    () => initialSaved.proofs || {},
  );
  const [earnedXp] = useState<Record<string, number>>(
    () => initialSaved.earnedXp || {},
  );
  const [supportUsed] = useState<Record<string, Help>>(
    () => initialSaved.supportUsed || {},
  );
  const [view, setView] = useState<View>('available');
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [shown, setShown] = useState(30);
  const [loading, setLoading] = useState(true);
  const tierLoadSeq = useRef(0);

  useEffect(() => {
    let live = true;
    const savedTier = readSavedLibraryState().lastTier;

    const requestedTier = new URLSearchParams(location.search).get('tier');
    loadTiersIndex()
      .then(async (index) => {
        if (!live) return;
        setTiers(index.tiers);
        const validTier = (id: string | null | undefined): id is TierId =>
          Boolean(id && index.tiers.some((tier) => tier.id === id));
        const initialTier: TierId = validTier(requestedTier)
          ? requestedTier
          : validTier(savedTier)
            ? savedTier
            : index.defaultTier;
        setActiveTier(initialTier);
        const seq = ++tierLoadSeq.current;
        const loaded = await loadTierQuestions(initialTier);
        if (!live || tierLoadSeq.current !== seq) return;
        setProblems(loaded);
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setError(
          'The question library could not be loaded. Please refresh the page.',
        );
        setLoading(false);
      });

    return () => {
      live = false;
    };
  }, []);

  const selectTier = (nextTier: TierId) => {
    if (nextTier === activeTier) return;
    setActiveTier(nextTier);
    setCategory('All');
    setSearch('');
    setShown(30);
    setError('');
    setLoading(true);
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...saved, lastTier: nextTier }),
      );
    } catch {}
    history.replaceState(
      null,
      '',
      `?page=library&tier=${encodeURIComponent(nextTier)}`,
    );
    const seq = ++tierLoadSeq.current;
    loadTierQuestions(nextTier)
      .then((loaded) => {
        if (tierLoadSeq.current !== seq) return;
        setProblems(loaded);
        setLoading(false);
      })
      .catch(() => {
        if (tierLoadSeq.current !== seq) return;
        setError(
          'That tier could not be loaded. Please refresh the page.',
        );
        setLoading(false);
      });
  };

  const activeTierInfo = tiers.find((tier) => tier.id === activeTier);
  const done = useMemo(
    () => verifiedCompletions(problems, savedDone, proofs),
    [problems, savedDone, proofs],
  );
  const categories = useMemo(
    () => ['All', ...new Set(problems.map((problem) => problem.category))],
    [problems],
  );
  const visible = useMemo(
    () =>
      problems.filter((problem) => {
        const completed = done.includes(problem.id);
        const statusMatches =
          view === 'all' || (view === 'completed' ? completed : !completed);
        const categoryMatches =
          category === 'All' || problem.category === category;
        const words = `${problem.title} ${problem.story}`.toLowerCase();
        return (
          statusMatches &&
          categoryMatches &&
          words.includes(search.trim().toLowerCase())
        );
      }),
    [problems, done, view, category, search],
  );
  return (
    <main className="min-h-screen bg-[#f7faf7] text-[#193d2a]">
      <header className="border-b border-[#d8e7dc] bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <a
              href={`./?tier=${encodeURIComponent(activeTier)}`}
              className="flex items-center gap-3"
            >
              <span className="grid size-9 place-items-center rounded-xl bg-[#dff46c]">
                <Sprout className="size-5" />
              </span>
              <div className="hidden md:block">
                <div className="text-lg font-black tracking-[-.04em]">
                  PySprout
                </div>
                <div className="text-xs font-bold uppercase tracking-[.14em] text-[#728778]">
                  Question library
                </div>
              </div>
            </a>
            <ModeSwitch active="arena" />
            <div className="ml-1 border-l border-[#e3ece5] pl-2">
              <TierSwitcher
                tiers={tiers}
                active={activeTier}
                onSelect={selectTier}
              />
            </div>
          </div>
          <a
            href={`./?tier=${encodeURIComponent(activeTier)}`}
            aria-label="Back to practice"
            className={buttonVariants({
              variant: 'outline',
              className: 'font-extrabold',
            })}
          >
            <ArrowLeft className="size-4" />
            <span className="hidden sm:inline">Back to practice</span>
          </a>
        </div>
      </header>

      <section className="mx-auto max-w-6xl px-4 py-8 sm:px-7 sm:py-12">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="mb-2 text-xs font-black uppercase tracking-[.15em] text-[#6d49c9]">
              {activeTierInfo
                ? `${activeTierInfo.label} · ${activeTierInfo.subtitle}`
                : 'Choose your next challenge'}
            </p>
            <h1 className="text-3xl font-black tracking-[-.045em] sm:text-4xl">
              Question library
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-[#657b6c]">
              {activeTierInfo?.description ||
                'Browse when you want something specific. Your regular practice screen will still suggest just five questions at a time.'}
            </p>
          </div>
          <div className="rounded-2xl border bg-white px-5 py-3 text-right shadow-sm">
            <div className="text-2xl font-black">
              {done.length}
              <span className="text-base text-[#7b8e80]">
                /{problems.length}
              </span>
            </div>
            <div className="text-xs font-black uppercase tracking-wider text-[#7b8e80]">
              Completed
            </div>
          </div>
        </div>

        {problems.length > 0 && (
          <div className="mb-6 rounded-2xl border bg-white p-4 shadow-sm">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex rounded-xl bg-[#edf3ee] p-1">
                {(['available', 'completed', 'all'] as View[]).map((item) => (
                  <button
                    key={item}
                    onClick={() => {
                      setView(item);
                      setShown(30);
                    }}
                    className={`flex-1 rounded-lg px-4 py-2 text-sm font-extrabold capitalize transition ${view === item ? 'bg-white text-[#173f2b] shadow-sm' : 'text-[#718576]'}`}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <label className="flex min-w-64 items-center gap-2 rounded-xl border bg-[#fbfdfb] px-3 py-2">
                <Search className="size-4 text-[#718576]" />
                <span className="sr-only">Search questions</span>
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setShown(30);
                  }}
                  placeholder="Search questions"
                  className="w-full bg-transparent text-sm outline-none placeholder:text-[#91a096]"
                />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
              {categories.map((item) => (
                <button
                  key={item}
                  onClick={() => {
                    setCategory(item);
                    setShown(30);
                  }}
                  className={`rounded-full border px-3 py-1.5 text-xs font-extrabold transition ${category === item ? 'border-[#6d49c9] bg-[#eee8ff] text-[#5c3daf]' : 'bg-white text-[#657b6c] hover:border-[#b9cbbd]'}`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}

        {error ? (
          <div className="rounded-2xl border border-[#f0c1b8] bg-[#fff4f1] p-5 font-bold text-[#8a4b32]">
            {error}
          </div>
        ) : loading ? (
          <div className="rounded-2xl border bg-white p-10 text-center text-sm font-bold text-[#718576]">
            Loading questions…
          </div>
        ) : !problems.length ? (
          <div className="rounded-2xl border border-dashed bg-white p-10 text-center">
            <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-[#dff46c]">
              <TierIcon tier={activeTier} className="size-5" />
            </span>
            <h2 className="text-lg font-black">
              No {activeTierInfo?.label} questions yet
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-[#718576]">
              Add YAML files under{' '}
              <code className="rounded bg-[#edf3ee] px-1.5 py-0.5 text-xs">
                questions/{activeTier}/
              </code>{' '}
              to populate this tier.
            </p>
            <Button
              onClick={() => selectTier(DEFAULT_TIER)}
              className="mt-5 bg-[#173f2b] font-extrabold text-white"
            >
              <Sprout className="size-4" />
              Browse Seed questions
            </Button>
          </div>
        ) : visible.length ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visible.slice(0, shown).map((problem) => {
                const completed = done.includes(problem.id);
                const support = supportUsed[problem.id];
                const earned = boundedXp(problem, earnedXp[problem.id]);
                return (
                  <a
                    key={problem.id}
                    href={`./?tier=${encodeURIComponent(problem.tier)}&question=${encodeURIComponent(problem.id)}`}
                    className={`group flex min-h-52 flex-col rounded-[20px] border p-5 shadow-[0_7px_24px_rgba(25,61,42,.05)] transition hover:-translate-y-1 hover:border-[#aac2af] hover:shadow-[0_12px_28px_rgba(25,61,42,.1)] ${completed ? 'border-[#c8dfa7] bg-[#fbfff4]' : 'bg-white'}`}
                  >
                    <div className="mb-5 flex items-center justify-between">
                      <span className="flex items-center gap-2">
                        <span
                          className={`grid size-8 place-items-center rounded-full ${completed ? 'bg-[#dff46c] text-[#173f2b]' : 'bg-[#dfeae2]'}`}
                        >
                          {completed ? (
                            <Check className="size-4" />
                          ) : (
                            <TierIcon tier={problem.tier} className="size-4" />
                          )}
                        </span>
                        <span className="rounded-full bg-[#edf3ee] px-3 py-1 text-xs font-black uppercase tracking-wider text-[#657b6c]">
                          {problem.category}
                        </span>
                      </span>
                      {completed && (
                        <span className="flex items-center gap-1 rounded-full bg-[#eaf8b6] px-2.5 py-1 text-xs font-black uppercase tracking-wider">
                          <Check className="size-3" />
                          Completed
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-black tracking-[-.035em]">
                      {problem.title}
                    </h2>
                    <p className="mt-2 line-clamp-3 text-sm leading-6 text-[#657b6c]">
                      {problem.story}
                    </p>
                    <div className="mt-auto flex items-center justify-between pt-5">
                      <span className="flex items-center gap-1 text-xs font-extrabold text-[#6d49c9]">
                        <Star className="size-4 fill-[#dff46c]" />
                        {completed
                          ? `${earned} XP earned`
                          : support === 'solution'
                            ? 'Practice only'
                            : `${problem.xp} XP`}
                      </span>
                      <span className="text-sm font-black text-[#173f2b] group-hover:text-[#6d49c9]">
                        {completed ? 'Open again' : 'Start puzzle'} →
                      </span>
                    </div>
                  </a>
                );
              })}
            </div>
            {shown < visible.length && (
              <div className="mt-7 text-center">
                <Button
                  variant="outline"
                  onClick={() => setShown((count) => count + 30)}
                  className="font-extrabold"
                >
                  Show 30 more
                </Button>
                <p className="mt-2 text-sm text-[#718576]">
                  Showing {Math.min(shown, visible.length)} of {visible.length}
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="rounded-2xl border border-dashed bg-white p-10 text-center">
            <span className="mx-auto mb-3 grid size-11 place-items-center rounded-full bg-[#edf3ee]">
              <TierIcon tier={activeTier} className="size-5" />
            </span>
            <h2 className="font-black">No questions found</h2>
            <p className="mt-1 text-sm text-[#718576]">
              Try another category, search, or status.
            </p>
          </div>
        )}
      </section>
    </main>
  );
}
