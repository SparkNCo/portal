"use client";

import { type ComponentProps, type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import { AlertCircle, FileText, FlaskConical, RotateCcw, SearchX, Sparkles, Ticket } from "lucide-react";
import { Button } from "@/components/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { smoothScrollTo } from "@/lib/smooth-scroll";
import { routeSlugFor } from "@/lib/developer-routes";
import { type AskAnswer, type AskSource, type AskTurn, MAX_HISTORY_TURNS, MAX_QUESTION_LENGTH, askProject } from "@/lib/ask-api";
import { fetchIssueById } from "@/lib/issues-api";
import { IssueDetailModal } from "@/components/client/issue-detail-modal";
import type { Issue } from "@/components/client/issues.types";
import { toast } from "sonner";

// The global query (SPA-582), at the top of the Dashboard: ask anything about
// this project and get a plain-text answer from its documents, test cases and
// issues, with the sources it came from.

const SOURCE_ICON = { document: FileText, test: FlaskConical, issue: Ticket } as const;
const SOURCE_LABEL = { document: "Document", test: "Test case", issue: "Issue" } as const;

// Where a cited document opens: the Documents page. Issues open their ticket
// modal right here, over the answer (see AnswerBlock); test cases have no page.
function documentHref(slug: string, source: AskSource): string | null {
  return source.type === "document" ? `/${routeSlugFor(slug)}/documents` : null;
}

// What the wait is doing, in the order the backend does it (search the
// sources, fetch the tickets, ask the AI). It's one request, so the steps
// move on by time; the last one stays until the answer is in.
const LOADING_STEPS = [
  { text: "Searching documents, tests and issues…", until: 2000 },
  { text: "Checking the project's tickets…", until: 4500 },
  { text: "Writing the answer…", until: Infinity },
] as const;

// Loading: a sliding bar, the step it's on, and the answer's outline where
// the answer will appear (so the page doesn't jump when it does).
function AskLoading() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - started), 250);
    return () => clearInterval(timer);
  }, []);
  const stepText = (LOADING_STEPS.find((s) => elapsed < s.until) ?? LOADING_STEPS[2]).text;
  const bar = "rounded bg-muted-foreground/15";

  return (
    <div className="space-y-3">
      <div
        role="progressbar"
        aria-label="Looking through the project's documents, test cases and issues"
        className="h-1 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-primary/30 via-primary to-primary/30 animate-progress-slide motion-reduce:animate-pulse" />
      </div>
      <p className="smalltext flex items-center gap-2 text-muted-foreground" aria-live="polite">
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary animate-pulse" aria-hidden="true" />
        {stepText}
      </p>
      <div className="space-y-2 animate-pulse" aria-hidden="true">
        <div className={`${bar} h-3 w-full`} />
        <div className={`${bar} h-3 w-11/12`} />
        <div className={`${bar} h-3 w-2/3`} />
      </div>
    </div>
  );
}

// One cited source: a card on two lines — its number, kind and ticket code
// with the status on the right, then its title — clickable where it has a
// page to open.
function SourceItem({
  slug,
  source,
  n,
  onOpenIssue,
  opening,
  idPrefix,
}: Readonly<{
  slug: string;
  source: AskSource;
  n: number;
  onOpenIssue: (source: AskSource) => void;
  opening: boolean;
  // Unique to its answer: a conversation shows several, each with a source 1.
  idPrefix: string;
}>) {
  const Icon = SOURCE_ICON[source.type];
  const href = documentHref(slug, source);
  const box =
    "flex h-full min-w-0 flex-col gap-1.5 rounded-lg border border-surface-line bg-background dark:bg-surface-raised px-3.5 py-3 transition-colors";
  const label = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="smalltext min-w-0 flex-1 truncate text-muted-foreground">
          {SOURCE_LABEL[source.type]}
          {source.type === "issue" && (
            <>
              {" "}
              <span className="font-semibold text-primary">{source.ref}</span>
            </>
          )}
        </span>
        {source.status && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 smalltext !font-medium !leading-tight text-primary">
            {source.status}
          </span>
        )}
      </span>
      <span className="smalltext line-clamp-2 font-medium text-foreground">{source.title}</span>
    </>
  );
  // A ticket opens in the modal; a source with a page links to it; the rest
  // are just shown.
  let content: ReactNode;
  if (source.type === "issue") {
    content = (
      <button
        type="button"
        onClick={() => onOpenIssue(source)}
        disabled={opening}
        aria-busy={opening || undefined}
        className={`${box} w-full text-left hover:border-primary/40 hover:bg-surface-hover disabled:cursor-wait disabled:opacity-70`}
      >
        {label}
      </button>
    );
  } else if (href) {
    content = (
      <Link href={href} className={`${box} hover:border-primary/40 hover:bg-surface-hover`}>
        {label}
      </Link>
    );
  } else {
    content = <span className={box}>{label}</span>;
  }
  return (
    <li id={`${idPrefix}-source-${n}`} className="min-w-0 scroll-mt-24 rounded-md target:ring-1 target:ring-primary/60">
      {source.type === "issue" ? (
        <button
          type="button"
          onClick={() => onOpenIssue(source)}
          disabled={opening}
          aria-busy={opening || undefined}
          className={`${box} w-full text-left hover:border-primary/40 hover:bg-surface-hover disabled:cursor-wait disabled:opacity-70`}
        >
          {label}
        </button>
      ) : href ? (
        <Link href={href} className={`${box} hover:border-primary/40 hover:bg-surface-hover`}>
          {label}
        </Link>
      ) : (
        <span className={box}>{label}</span>
      )}
    </li>
  );
}

// The answer's own panel, below the question's (white in light mode, on the
// beige page; the dark panel in dark mode): an orange "Answer" label,
// then (while it's written) the loading steps, or the answer — its title,
// its text or points (values in orange) and the sources. "Not found" is one quieter line.
function AnswerPanel({ className, children }: Readonly<{ className?: string; children: ReactNode }>) {
  return (
    <Card className={cn("bg-surface-raised dark:bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl", className)}>
      <CardHeader className="pb-3">
        <CardTitle level={2} className="flex items-center gap-2 smalltext !font-semibold uppercase tracking-wide text-primary">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Answer
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// Ticket codes (SPA-456) in the answer become orange links: to their source
// card when it's listed, else just orange text.
function withCitationLinks(answer: string, sources: AskSource[]): string {
  // The backend's [n] markers aren't shown at the end of each point (they
  // cluttered the bullets); the source cards below keep their numbers.
  const unmarked = answer.replace(/[ \t]*\[\d+\]/g, "");
  return unmarked.replace(/\b[A-Z][A-Z0-9]*-\d+\b/g, (code) => {
    const i = sources.findIndex((s) => s.type === "issue" && s.ref?.toUpperCase() === code);
    return `[${code}](#ask-code-${i + 1})`;
  });
}

function CitationLink({
  href,
  children,
  idPrefix,
  node: _node,
  ...rest
}: ComponentProps<"a"> & { node?: unknown; idPrefix: string }) {
  if (href?.startsWith("#ask-code-")) {
    const n = href.slice("#ask-code-".length);
    return n === "0" ? (
      <span className="font-semibold text-primary">{children}</span>
    ) : (
      <a href={`#${idPrefix}-source-${n}`} className="font-semibold text-primary no-underline hover:underline">
        {children}
      </a>
    );
  }
  return (
    <a href={href} {...rest} className="text-primary underline" target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function AnswerBlock({ slug, result }: Readonly<{ slug: string; result: AskAnswer }>) {
  // An issue source opens its ticket modal here, over the answer, instead of
  // going to another page. The source only has the id, so the ticket itself
  // is fetched on click.
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [viewingIssue, setViewingIssue] = useState<Issue | null>(null);
  // This answer's sources' ids, apart from the other answers' in the conversation.
  const idPrefix = `ask${useId().replace(/[^\w-]/g, "")}`;
  const markdownLinks = useMemo(
    () => ({ a: (props: ComponentProps<"a"> & { node?: unknown }) => <CitationLink {...props} idPrefix={idPrefix} /> }),
    [idPrefix],
  );

  async function openIssue(source: AskSource) {
    setOpeningId(source.id);
    try {
      setViewingIssue((await fetchIssueById(source.id)) as Issue);
    } catch {
      toast.error("Couldn't open that ticket. Please try again.");
    } finally {
      setOpeningId(null);
    }
  }

  if (!result.found) {
    return (
      <div className="flex items-start gap-2.5" role="status">
        <SearchX className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p className="smalltext text-muted-foreground">
          {result.answer ||
            "Nothing in this project's documents, test cases or issues covers that. Try asking it another way."}
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-4" role="status">
      {result.title && (
        <h3 className="body font-semibold text-foreground">
          {/* Ticket codes in orange, as in the answer below. */}
          {result.title.split(/(\b[A-Z][A-Z0-9]*-\d+\b)/).map((part, i) =>
            i % 2 === 1 ? (
              <span key={i} className="text-primary">
                {part}
              </span>
            ) : (
              part
            ),
          )}
        </h3>
      )}
      {/* Styled by hand: there's no typography plugin, and Tailwind's reset
          drops list bullets. */}
      <div className="smalltext text-foreground [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5 [&_li]:marker:text-primary [&_p]:leading-relaxed [&_strong]:font-semibold [&_strong]:text-primary [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
        <ReactMarkdown remarkPlugins={[remarkBreaks]} components={markdownLinks}>
          {withCitationLinks(result.answer, result.sources)}
        </ReactMarkdown>
      </div>
      {result.sources.length > 0 && (
        <div className="space-y-2 border-t border-surface-line pt-3">
          {/* The flex gap spaces the label and the count. */}
          <p className="flex items-center gap-2 smalltext !font-semibold uppercase tracking-wide text-muted-foreground">
            <span>Sources</span>
            <span className="rounded-full bg-background dark:bg-surface-raised px-2 py-1 font-mono smalltext !font-semibold normal-case !leading-none text-foreground">
              {result.sources.length}
            </span>
          </p>
          {/* Two per row from sm up; one per row on phones. */}
          <ul className="grid gap-2 sm:grid-cols-2">
            {result.sources.map((source, i) => (
              <SourceItem
                key={`${source.type}-${source.id}`}
                slug={slug}
                source={source}
                n={i + 1}
                onOpenIssue={openIssue}
                opening={openingId === source.id}
                idPrefix={idPrefix}
              />
            ))}
          </ul>
        </div>
      )}
      {viewingIssue && (
        <IssueDetailModal issue={viewingIssue} slug={slug} onClose={() => setViewingIssue(null)} />
      )}
    </div>
  );
}

// What a follow-up sends of an earlier turn: the answer's title and text,
// and the tickets it listed (so "which of those…" knows which ones).
function historyTurn(turn: Turn): AskTurn {
  const { result } = turn;
  const tickets = result.sources.filter((s) => s.type === "issue").map((s) => s.ref);
  const answer = [
    result.title,
    result.answer || (result.found ? "" : "Nothing in the project covers that."),
    tickets.length ? `Tickets: ${tickets.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { question: turn.question, answer };
}

type Turn = { id: number; question: string; result: AskAnswer };

// One question and its answer (or the loading steps while it's written).
function TurnPanel({
  slug,
  question,
  result,
  className,
  panelRef,
}: Readonly<{
  slug: string;
  question: string;
  result?: AskAnswer;
  className?: string;
  panelRef?: Ref<HTMLDivElement>;
}>) {
  return (
    <div ref={panelRef} className="scroll-mt-24">
      <AnswerPanel className={className}>
        <div className="space-y-3">
          <p className="smalltext whitespace-pre-wrap break-words text-muted-foreground">
            <span className="sr-only">Your question: </span>
            {question}
          </p>
          {result ? <AnswerBlock slug={slug} result={result} /> : <AskLoading />}
        </div>
      </AnswerPanel>
    </div>
  );
}

export function AskProject({
  slug,
  hero = false,
}: Readonly<{
  slug: string;
  /** The Dashboard's: nearly fills the screen, with a title over the box. */
  hero?: boolean;
}>) {
  const [question, setQuestion] = useState("");
  // The conversation: each question with its answer, oldest first. A new
  // question is a follow-up: the earlier turns go with it as context, until
  // "New conversation" clears them.
  const [turns, setTurns] = useState<Turn[]>([]);
  const nextTurnId = useRef(0);
  const ask = useMutation({
    mutationFn: ({ q, history }: { q: string; history: AskTurn[] }) => askProject(slug, q, history),
    onSuccess: (result, { q }) => {
      nextTurnId.current += 1;
      const id = nextTurnId.current;
      setTurns((prev) => [...prev, { id, question: q, result }]);
      // Answered: the box is ready for the next question. After a failure the
      // question stays, so it can be asked again.
      setQuestion("");
    },
  });

  // Only while it's answered.
  const locked = ask.isPending;

  const trimmed = question.trim();
  const canAsk = !!slug && trimmed.length > 0 && trimmed.length <= MAX_QUESTION_LENGTH && !locked;

  function submit() {
    if (canAsk) {
      ask.mutate({ q: trimmed, history: turns.slice(-MAX_HISTORY_TURNS).map(historyTurn) });
    }
  }

  function newConversation() {
    setTurns([]);
    ask.reset();
  }

  // The question being answered comes into view (the box sits below the
  // conversation, so it'd be under the earlier answers otherwise).
  const pendingRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ask.isPending && turns.length > 0 && pendingRef.current) {
      return smoothScrollTo(pendingRef.current, 96);
    }
  }, [ask.isPending, turns.length]);

  const inConversation = turns.length > 0;

  const form = (
    <div className="space-y-3">
      {/* One box: a multiline question with the Ask button inside it,
          below the text. The box carries the focus ring for both. Input
          colors (--secondary): cream in dark mode, white in light. */}
      {/* While it's answered it only stops being editable (readOnly below),
          it isn't dimmed. */}
      <form
        className="rounded-lg bg-secondary text-secondary-foreground focus-within:ring-2 focus-within:ring-ring"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="ask-project-question" className="sr-only">
          Your question about this project
        </label>
        <Textarea
          id="ask-project-question"
          readOnly={locked}
          aria-readonly={locked || undefined}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={
            inConversation
              ? "Ask a follow-up, e.g. Which of those are still in QA?"
              : "e.g. What's left before the login with SSO is done?"
          }
          maxLength={MAX_QUESTION_LENGTH}
          rows={3}
          aria-describedby="ask-project-keys"
          className="min-h-[88px] resize-none smalltext border-0 bg-transparent text-secondary-foreground shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
        />
        <div className="flex items-center justify-between gap-3 px-3 pb-3">
          <span id="ask-project-keys" className="smalltext text-secondary-foreground/60">
            {locked ? (
              <span className="hidden sm:inline">Looking for the answer…</span>
            ) : (
              <>
                <span className="hidden sm:inline">Enter to ask · Shift + Enter for a new line</span>
                <span className="sm:hidden sr-only">Enter to ask</span>
              </>
            )}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {/* New conversation sets its own text color: outline only sets
                the background, and the box's text-secondary-foreground is
                dark, unreadable on dark mode's near-black button. */}
            {inConversation && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={newConversation}
                disabled={locked}
                className="smalltext text-foreground"
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                New conversation
              </Button>
            )}
            <Button type="submit" size="sm" disabled={!canAsk} className="smalltext">
              <Sparkles className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              {locked ? "Asking…" : "Ask"}
            </Button>
          </div>
        </div>
      </form>

      {ask.isError && (
        <p className="smalltext text-destructive flex items-start gap-1.5" role="alert">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
          {(ask.error as Error).message}
        </p>
      )}
    </div>
  );

  // Each answer in a panel of its own, oldest first, and the one being
  // written at the end from the moment it's asked (the loading steps hold its
  // place, so the page doesn't jump).
  const panelClass = hero ? "rounded-xl border-surface-line" : undefined;
  const conversation = (
    <>
      {turns.map((turn) => (
        <TurnPanel key={turn.id} slug={slug} question={turn.question} result={turn.result} className={panelClass} />
      ))}
      {ask.isPending && (
        <TurnPanel slug={slug} question={ask.variables.q} className={panelClass} panelRef={pendingRef} />
      )}
    </>
  );
  const asked = inConversation || ask.isPending;

  // At least 70% of the screen's height (the ticket asks for 50vh at least),
  // so the next panel only peeks in below and people see there's more on the
  // page. Centered until asked; then at the top, so nothing moves when the
  // answer comes in. Once asked, the box goes below the conversation, for the
  // follow-ups.
  if (hero) {
    return (
      <section
        aria-labelledby="ask-project-heading"
        className={cn(
          "mx-auto flex min-h-[70svh] w-full max-w-3xl flex-col gap-6 py-6",
          !asked && "justify-center",
        )}
      >
        <div className="space-y-2 text-center">
          {/* Larger than heading1 (40px): the page's headline. */}
          <h2 id="ask-project-heading" className="text-[40px] font-bold leading-tight tracking-tight text-foreground md:text-[56px]">
            Ask your app anything
          </h2>
          <p className="smalltext text-muted-foreground">
            How it works, how it&apos;s built and what its current status is.
          </p>
        </div>
        {conversation}
        {form}
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {conversation}
      <Card className="bg-surface-raised dark:bg-surface text-foreground border-transparent sm:border-surface-line rounded-none sm:rounded-xl">
        <CardHeader className="pb-3">
          <CardTitle level={2} className="body font-semibold flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            Ask your app anything
          </CardTitle>
        </CardHeader>
        <CardContent>{form}</CardContent>
      </Card>
    </div>
  );
}
