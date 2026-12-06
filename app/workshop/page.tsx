'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Copy,
  FilePlus2,
  FlaskConical,
  Save,
  Search,
  Sprout,
  Trash2,
} from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type Example = { input: string; output: string; explanation: string };
type Test = { input: string; output: string };
type Question = {
  id: string;
  version: number;
  order: number;
  title: string;
  category: string;
  story: string;
  input: string;
  output: string;
  thingsToKnow: string[];
  examples: Example[];
  xp: number;
  limits: { timeSeconds: number; memoryMb: number };
  concepts: string[];
  hint: string;
  solution: string;
  hiddenTests: Test[];
};
type Summary = Pick<
  Question,
  'id' | 'title' | 'category' | 'version' | 'order'
>;
type PendingAction =
  | { kind: 'open'; id: string }
  | { kind: 'new' }
  | { kind: 'leave' };

const API = 'http://localhost:8790';
const categories = [
  'Numbers',
  'Choices',
  'Repetition',
  'Text',
  'Collections',
  'Grids',
  'Number patterns',
];
const blank = (): Question => ({
  id: '',
  version: 1,
  order: 0,
  title: '',
  category: 'Numbers',
  story: '',
  input: '',
  output: '',
  thingsToKnow: [''],
  examples: [
    { input: '', output: '', explanation: '' },
    { input: '', output: '', explanation: '' },
  ],
  xp: 100,
  limits: { timeSeconds: 2, memoryMb: 64 },
  concepts: [''],
  hint: '',
  solution: '',
  hiddenTests: [
    { input: '', output: '' },
    { input: '', output: '' },
    { input: '', output: '' },
  ],
});

export default function Workshop() {
  const [questions, setQuestions] = useState<Summary[]>([]);
  const [draft, setDraft] = useState<Question>(blank);
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  const request = async <T,>(path: string, options?: RequestInit): Promise<T> => {
    const response = await fetch(`${API}${path}`, options);
    const data = (await response.json()) as T & {
      error?: string;
      errors?: string[];
    };
    if (!response.ok) {
      const error = new Error(data.error || 'The workshop request failed');
      Object.assign(error, { details: data.errors || [] });
      throw error;
    }
    return data;
  };
  const refresh = async (choose?: string) => {
    const items = await request<Summary[]>('/questions');
    setQuestions(items);
    if (choose) await openQuestion(choose);
  };
  const openQuestion = async (id: string) => {
    setBusy(true);
    setMessage('');
    setErrors([]);
    try {
      setDraft(await request<Question>(`/questions/${encodeURIComponent(id)}`));
      setSelected(id);
      setDirty(false);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Question could not be opened',
      );
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const load = window.setTimeout(() => {
      refresh().catch(() =>
        setMessage(
          'Start PySprout with npm run dev:lan on this computer to use the workshop.',
        ),
      );
    }, 0);
    return () => window.clearTimeout(load);
  }, []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const filtered = useMemo(
    () =>
      questions.filter((item) =>
        `${item.title} ${item.id} ${item.category}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      ),
    [questions, search],
  );
  const change = <K extends keyof Question>(key: K, value: Question[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setDirty(true);
    setMessage('');
  };
  const newQuestion = () => {
    setDraft(blank());
    setSelected(null);
    setDirty(false);
    setErrors([]);
    setMessage('New question');
  };
  const guard = (action: PendingAction) => {
    if (dirty) setPendingAction(action);
    else runPending(action);
  };
  const runPending = (action: PendingAction) => {
    setPendingAction(null);
    if (action.kind === 'open') void openQuestion(action.id);
    else if (action.kind === 'new') newQuestion();
    else window.location.assign('/');
  };
  const duplicate = () => {
    setDraft((current) => ({
      ...current,
      id: `${current.id}-copy`,
      title: `${current.title} copy`,
      version: 1,
      order: 0,
    }));
    setSelected(null);
    setDirty(true);
    setErrors([]);
    setMessage('Duplicated as a new draft');
  };
  const validate = async () => {
    setBusy(true);
    setMessage('Checking the question and running every test…');
    setErrors([]);
    try {
      const result = await request<{ valid: boolean; errors: string[] }>('/validate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft),
      });
      setErrors(result.errors);
      setMessage(
        result.valid
          ? 'Everything passed. This question is ready to save.'
          : 'Some things need attention.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Validation failed');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setMessage('Checking and saving…');
    setErrors([]);
    try {
      const editing = selected !== null;
      const saved = (await request(
        editing ? `/questions/${encodeURIComponent(selected)}` : '/questions',
        {
          method: editing ? 'PUT' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(draft),
        },
      )) as Question;
      setDraft(saved);
      setSelected(saved.id);
      setDirty(false);
      setMessage(`Saved ${saved.title} · version ${saved.version}`);
      setQuestions(await request<Summary[]>('/questions'));
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Question could not be saved',
      );
      setErrors((error as Error & { details?: string[] }).details || []);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await request(`/questions/${encodeURIComponent(selected)}`, {
        method: 'DELETE',
      });
      setQuestions(await request<Summary[]>('/questions'));
      newQuestion();
      setMessage('Question deleted and the bank rebuilt.');
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Question could not be deleted',
      );
    } finally {
      setBusy(false);
      setDeleteOpen(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#eef4ef] text-[#193d2a]">
      <header className="border-b border-[#d8e7dc] bg-white">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between px-5">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-xl bg-[#dff46c]">
              <Sprout className="size-5" />
            </span>
            <div>
              <div className="text-lg font-black tracking-[-.04em]">
                Question Workshop
              </div>
              <div className="text-xs font-bold text-[#728778]">
                Only available on this computer
              </div>
            </div>
          </div>
          <Link
            href="/"
            onClick={(event) => {
              if (!dirty) return;
              event.preventDefault();
              guard({ kind: 'leave' });
            }}
            className={buttonVariants({ variant: 'outline' })}
          >
            <ArrowLeft className="size-4" />
            Back to PySprout
          </Link>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1600px] lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="border-r border-[#d8e7dc] bg-white p-4 lg:sticky lg:top-0 lg:h-[calc(100vh-64px)] lg:overflow-y-auto">
          <Button
            onClick={() => guard({ kind: 'new' })}
            className="mb-3 w-full bg-[#173f2b] font-extrabold text-white"
          >
            <FilePlus2 className="size-4" />
            New question
          </Button>
          <div className="mb-4 flex items-center gap-2 rounded-xl border bg-[#f7faf7] px-3">
            <Search className="size-4 text-[#75877b]" />
            <span className="sr-only">Search questions</span>
            <Input
              aria-label="Search questions"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search the bank"
              className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
          <p className="mb-2 px-2 text-xs font-black uppercase tracking-wider text-[#75877b]">
            {search ? `${filtered.length} of ${questions.length} questions` : `${questions.length} questions`}
          </p>
          <nav className="space-y-1">
            {filtered.map((item) => (
              <button
                key={item.id}
                onClick={() => guard({ kind: 'open', id: item.id })}
                className={`w-full rounded-xl px-3 py-2.5 text-left transition ${selected === item.id ? 'bg-[#173f2b] text-white' : 'hover:bg-[#eef4ef]'}`}
              >
                <span className="block text-xs font-bold opacity-60">
                  {item.category} · v{item.version}
                </span>
                <span className="font-extrabold">{item.title}</span>
              </button>
            ))}
          </nav>
        </aside>
        <section className="p-4 sm:p-7">
          <div className="mx-auto max-w-5xl">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[.14em] text-[#6d49c9]">
                  {selected
                    ? `Editing version ${draft.version}`
                    : 'Unsaved draft'}
                </p>
                <h1 className="text-3xl font-black tracking-[-.04em]">
                  {draft.title || 'New question'}
                </h1>
              </div>
              <div className="flex flex-wrap gap-2">
                {selected && (
                  <>
                    <Button variant="outline" onClick={duplicate}>
                      <Copy className="size-4" />
                      Duplicate
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setDeleteOpen(true)}
                      className="text-red-700"
                    >
                      <Trash2 className="size-4" />
                      Delete
                    </Button>
                  </>
                )}
                <Button variant="outline" onClick={validate} disabled={busy}>
                  <FlaskConical className="size-4" />
                  Check everything
                </Button>
                <Button
                  onClick={save}
                  disabled={busy || !dirty}
                  className="bg-[#173f2b] text-white"
                >
                  <Save className="size-4" />
                  Save question
                </Button>
              </div>
            </div>
            {(message || errors.length > 0) && (
              <div
                className={`mb-5 rounded-2xl border p-4 ${errors.length ? 'border-[#efb5a9] bg-[#fff4f1]' : 'border-[#c8dfa7] bg-[#f4fadf]'}`}
              >
                <p className="font-extrabold">{message}</p>
                {errors.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                    {errors.map((error) => (
                      <li key={error}>{error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <Tabs defaultValue="student">
              <TabsList className="mb-4 h-10">
                <TabsTrigger value="student" className="px-4">
                  Student view
                </TabsTrigger>
                <TabsTrigger value="help" className="px-4">
                  Help & solution
                </TabsTrigger>
                <TabsTrigger value="tests" className="px-4">
                  Tests
                </TabsTrigger>
              </TabsList>
              <TabsContent value="student">
                <div className="grid gap-5 xl:grid-cols-[1fr_.8fr]">
                  <Panel title="Question wording">
                    <Field label="Stable ID">
                      <Input
                        value={draft.id}
                        disabled={!!selected}
                        onChange={(event) =>
                          change('id', slug(event.target.value))
                        }
                        placeholder="rainy-day-total"
                      />
                      <p className="text-xs leading-5 text-[#6b8172]">
                        Used to remember student progress. Do not change it after
                        publishing.
                      </p>
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field label="Title">
                        <Input
                          value={draft.title}
                          onChange={(event) =>
                            change('title', event.target.value)
                          }
                        />
                      </Field>
                      <Field label="Broad category">
                        <select
                          value={draft.category}
                          onChange={(event) =>
                            change('category', event.target.value)
                          }
                          className="h-9 w-full rounded-md border bg-white px-3 text-sm"
                        >
                          {categories.map((item) => (
                            <option key={item}>{item}</option>
                          ))}
                        </select>
                      </Field>
                    </div>
                    <Field label="Story or situation">
                      <Textarea
                        value={draft.story}
                        onChange={(event) =>
                          change('story', event.target.value)
                        }
                        className="min-h-24"
                      />
                    </Field>
                    <Field label="Input">
                      <Textarea
                        value={draft.input}
                        onChange={(event) =>
                          change('input', event.target.value)
                        }
                        className="min-h-24"
                      />
                    </Field>
                    <Field label="Output">
                      <Textarea
                        value={draft.output}
                        onChange={(event) =>
                          change('output', event.target.value)
                        }
                        className="min-h-20"
                      />
                    </Field>
                    <Field label="Things to know · one per line">
                      <Textarea
                        value={draft.thingsToKnow.join('\n')}
                        onChange={(event) =>
                          change('thingsToKnow', lines(event.target.value))
                        }
                      />
                    </Field>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <NumberField
                        label="Base XP"
                        value={draft.xp}
                        onChange={(xp) => change('xp', xp)}
                      />
                      <NumberField
                        label="Seconds"
                        value={draft.limits.timeSeconds}
                        onChange={(timeSeconds) =>
                          change('limits', { ...draft.limits, timeSeconds })
                        }
                      />
                      <NumberField
                        label="Memory MB"
                        value={draft.limits.memoryMb}
                        onChange={(memoryMb) =>
                          change('limits', { ...draft.limits, memoryMb })
                        }
                      />
                    </div>
                    <p className="text-xs leading-5 text-[#6b8172]">
                      Use a base XP band of 50, 75, 100, 125, or 150. Students
                      can earn an additional 50% for solving without help.
                    </p>
                  </Panel>
                  <Preview question={draft} />
                </div>
              </TabsContent>
              <TabsContent value="help">
                <Panel title="Private help">
                  <Field label="Internal concepts · comma separated">
                    <Input
                      value={draft.concepts.join(', ')}
                      onChange={(event) =>
                        change(
                          'concepts',
                          event.target.value
                            .split(',')
                            .map((item) => item.trim()),
                        )
                      }
                    />
                  </Field>
                  <Field label="Hint">
                    <Textarea
                      value={draft.hint}
                      onChange={(event) => change('hint', event.target.value)}
                      className="min-h-28"
                    />
                  </Field>
                  <Field label="Complete reference solution">
                    <Textarea
                      value={draft.solution}
                      onChange={(event) =>
                        change('solution', event.target.value)
                      }
                      spellCheck={false}
                      className="min-h-72 bg-[#16251e] font-mono text-[#e7f7ea]"
                    />
                  </Field>
                </Panel>
              </TabsContent>
              <TabsContent value="tests">
                <div className="space-y-5">
                  <Panel
                    title="Visible examples"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          change('examples', [
                            ...draft.examples,
                            { input: '', output: '', explanation: '' },
                          ])
                        }
                      >
                        Add example
                      </Button>
                    }
                  >
                    {draft.examples.map((example, index) => (
                      <CaseEditor
                        key={index}
                        title={`Example ${index + 1}`}
                        value={example}
                        removable={draft.examples.length > 2}
                        onRemove={() =>
                          change(
                            'examples',
                            draft.examples.filter((_, item) => item !== index),
                          )
                        }
                        onChange={(value) =>
                          change(
                            'examples',
                            draft.examples.map((item, itemIndex) =>
                              itemIndex === index ? (value as Example) : item,
                            ),
                          )
                        }
                        explanation
                      />
                    ))}
                  </Panel>
                  <Panel
                    title="Hidden tests"
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          change('hiddenTests', [
                            ...draft.hiddenTests,
                            { input: '', output: '' },
                          ])
                        }
                      >
                        Add hidden test
                      </Button>
                    }
                  >
                    {draft.hiddenTests.map((test, index) => (
                      <CaseEditor
                        key={index}
                        title={`Hidden test ${index + 1}`}
                        value={test}
                        removable={draft.hiddenTests.length > 3}
                        onRemove={() =>
                          change(
                            'hiddenTests',
                            draft.hiddenTests.filter(
                              (_, item) => item !== index,
                            ),
                          )
                        }
                        onChange={(value) =>
                          change(
                            'hiddenTests',
                            draft.hiddenTests.map((item, itemIndex) =>
                              itemIndex === index ? value : item,
                            ),
                          )
                        }
                      />
                    ))}
                  </Panel>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        </section>
      </div>
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{draft.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes its source file and rebuilds the student question
              bank. Git can recover it if needed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep question</AlertDialogCancel>
            <AlertDialogAction
              onClick={remove}
              className="bg-red-700 text-white"
            >
              Delete question
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={pendingAction !== null}
        onOpenChange={(open) => !open && setPendingAction(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Changes to “{draft.title || 'this new question'}” have not been
              saved. Continuing will discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingAction && runPending(pendingAction)}
              className="bg-red-700 text-white"
            >
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[20px] border bg-white p-5 shadow-sm">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="text-lg font-black">{title}</h2>
        {action}
      </div>
      <div className="space-y-5">{children}</div>
    </section>
  );
}
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label className="text-sm font-extrabold">{label}</Label>
      {children}
    </div>
  );
}
function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <Field label={label}>
      <Input
        type="number"
        min={1}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </Field>
  );
}
function CaseEditor({
  title,
  value,
  onChange,
  onRemove,
  removable,
  explanation = false,
}: {
  title: string;
  value: Test | Example;
  onChange: (value: Test | Example) => void;
  onRemove: () => void;
  removable: boolean;
  explanation?: boolean;
}) {
  return (
    <div className="rounded-2xl border bg-[#f8faf8] p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-black">{title}</h3>
        {removable && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRemove}
            className="text-red-700"
          >
            <Trash2 className="size-4" />
            Remove
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Input">
          <Textarea
            value={value.input}
            onChange={(event) =>
              onChange({ ...value, input: event.target.value })
            }
            spellCheck={false}
            className="min-h-24 font-mono"
          />
        </Field>
        <Field label="Expected output">
          <Textarea
            value={value.output}
            onChange={(event) =>
              onChange({ ...value, output: event.target.value })
            }
            spellCheck={false}
            className="min-h-24 font-mono"
          />
        </Field>
      </div>
      {explanation && (
        <div className="mt-3">
          <Field label="Beginner-friendly explanation">
            <Input
              value={(value as Example).explanation}
              onChange={(event) =>
                onChange({ ...value, explanation: event.target.value })
              }
            />
          </Field>
        </div>
      )}
    </div>
  );
}
function Preview({ question }: { question: Question }) {
  return (
    <aside className="self-start rounded-[20px] border bg-white p-5 shadow-sm">
      <p className="mb-1 text-xs font-black uppercase tracking-wider text-[#6d49c9]">
        Student preview
      </p>
      <h2 className="text-2xl font-black">
        {question.title || 'Untitled question'}
      </h2>
      <PreviewPart title="Challenge" text={question.story} />
      <PreviewPart title="Input" text={question.input} />
      <PreviewPart title="Output" text={question.output} />
      <PreviewPart
        title="Things to know"
        text={question.thingsToKnow.filter(Boolean).join('\n')}
      />
      {question.examples.map((example, index) => (
        <div key={index} className="mt-4 rounded-xl border p-3">
          <p className="mb-2 text-xs font-black uppercase">
            Example {index + 1}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <pre className="whitespace-pre-wrap font-mono text-xs">
              {example.input || 'Input'}
            </pre>
            <pre className="whitespace-pre-wrap font-mono text-xs">
              {example.output || 'Output'}
            </pre>
          </div>
          <p className="mt-3 border-t pt-3 text-sm leading-5 text-[#6b8172]">
            {example.explanation || 'Explanation not written yet'}
          </p>
        </div>
      ))}
    </aside>
  );
}
function PreviewPart({ title, text }: { title: string; text: string }) {
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-xs font-black uppercase tracking-wider text-[#6d49c9]">
        {title}
      </h3>
      <p className="whitespace-pre-line text-sm leading-6 text-[#587060]">
        {text || 'Not written yet'}
      </p>
    </div>
  );
}
const lines = (value: string) => value.split('\n');
const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
