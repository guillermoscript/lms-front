import { useState } from "react";
import { useToolContext, useViewTheme } from "mcp-use/react";
import { Brand } from "../shared/branding";
import { useFormat, useStrings } from "../shared/i18n";
import { LoadMore, usePagedItems } from "../shared/paging";
import { withWidgetBoundary } from "../shared/error-boundary";
import { ViewPending } from "../shared/view-pending";
import { Markdown } from "../shared/markdown";
import { type Props, type Result } from "./schema";
import "virtual:mcp-use/tailwind.css";

// ── Strings ──────────────────────────────────────────────────────────────────

const STRINGS = {
  en: {
    loading: "Loading your exam results…",
    title: "My Exam Results",
    subtitle: (n: number, count: string) => `${count} submission${n === 1 ? "" : "s"}`,
    avgScore: (avg: string) => ` · ${avg} avg score`,
    emptyTitle: "No exam submissions yet",
    emptyHint: "Your scores and feedback will appear here after you take an exam.",
    hideFeedback: "Hide feedback ▲",
    showFeedback: "Feedback ▼",
    reviewStatus: {
      approved: "Approved",
      graded: "Graded",
      rejected: "Rejected",
      failed: "Failed",
      pending: "Pending",
    } as Record<string, string>,
  },
  es: {
    loading: "Cargando tus resultados de examen…",
    title: "Mis resultados de exámenes",
    subtitle: (n: number, count: string) => `${count} ${n === 1 ? "entrega" : "entregas"}`,
    avgScore: (avg: string) => ` · nota media ${avg}`,
    emptyTitle: "Todavía no hay entregas de examen",
    emptyHint: "Tus notas y comentarios aparecerán aquí después de realizar un examen.",
    hideFeedback: "Ocultar comentarios ▲",
    showFeedback: "Comentarios ▼",
    reviewStatus: {
      approved: "Aprobada",
      graded: "Calificada",
      rejected: "Rechazada",
      failed: "Suspendida",
      pending: "Pendiente",
    } as Record<string, string>,
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────────

const PASS_THRESHOLD = 70;

// ── Component ────────────────────────────────────────────────────────────────

function MyExamResults() {
  const view = useToolContext();
  const dark = useViewTheme() === "dark";
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const t = useStrings(STRINGS);
  const fmt = useFormat();

  // Before the ready guard: hooks run unconditionally, and the seed is
  // re-read from props on every render until a page is actually appended.
  const props = view.status === "ready" ? (view.toolOutput as Props) : undefined;
  const paged = usePagedItems<Result>({
    toolName: "lms_my_exam_results",
    itemsKey: "results",
    initialItems: props?.results,
    page: props,
  });

  if (view.status !== "ready") {
    return (
      <>
        <Brand />
        <div className={dark ? "dark" : ""}>
          <ViewPending view={view} label={t.loading} />
        </div>
      </>
    );
  }

  const { total } = props as Props;
  const results = paged.items;
  // Recomputed from the rows on screen: the server's average covers one page.
  const graded = results.filter((r) => r.score !== null);
  const average_score =
    graded.length > 0
      ? Math.round(graded.reduce((sum, r) => sum + (r.score ?? 0), 0) / graded.length)
      : null;

  const toggle = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <Brand />
      <div className={dark ? "dark" : ""}>
        <div className="mx-auto max-w-[760px] bg-zinc-50 p-6 font-sans dark:bg-zinc-950">
          <div className="mb-[18px] flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="m-0 text-[22px] font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              {t.title}
            </h1>
            <span className="text-[13px] text-zinc-500 dark:text-zinc-400">
              {t.subtitle(total, fmt.number(total))}
              {average_score !== null
                ? t.avgScore(fmt.number(Math.round(average_score)))
                : ""}
            </span>
          </div>

          {results.length === 0 ? (
            <div className="rounded-xl border border-zinc-200 bg-white p-10 text-center dark:border-zinc-800 dark:bg-zinc-900">
              <div className="mb-2 text-3xl">📝</div>
              <p className="m-0 text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                {t.emptyTitle}
              </p>
              <p className="mt-1.5 mb-0 text-[13px] text-zinc-400 dark:text-zinc-500">
                {t.emptyHint}
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
              {results.map((r, idx) => {
                const graded = r.score !== null;
                const passed = graded && (r.score ?? 0) >= PASS_THRESHOLD;
                const isOpen = expanded.has(r.submission_id);
                const hasNotes = !!r.feedback || !!r.question_comments?.length;
                return (
                  <div
                    key={r.submission_id}
                    className={
                      idx === results.length - 1
                        ? ""
                        : "border-b border-zinc-200 dark:border-zinc-800"
                    }
                  >
                    <div
                      role={hasNotes ? "button" : undefined}
                      tabIndex={hasNotes ? 0 : undefined}
                      aria-expanded={hasNotes ? isOpen : undefined}
                      className={`flex items-center gap-3 px-4 py-[13px] ${
                        hasNotes ? "cursor-pointer" : "cursor-default"
                      }`}
                      onClick={() => hasNotes && toggle(r.submission_id)}
                      onKeyDown={(e) => {
                        if (hasNotes && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          toggle(r.submission_id);
                        }
                      }}
                    >
                      {/* Score badge */}
                      <span
                        className={`min-w-[46px] shrink-0 rounded-[10px] px-2 py-[5px] text-center text-sm font-bold tabular-nums ${
                          graded
                            ? passed
                              ? "bg-green-100 text-green-600 dark:bg-green-900 dark:text-green-400"
                              : "bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400"
                            : "bg-zinc-100 text-zinc-500 dark:bg-zinc-700 dark:text-zinc-400"
                        }`}
                      >
                        {graded ? Math.round(r.score ?? 0) : "—"}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="overflow-hidden text-sm font-semibold text-ellipsis whitespace-nowrap text-zinc-900 dark:text-zinc-100">
                          {r.exam_title}
                        </div>
                        <div className="mt-0.5 text-xs text-zinc-400 dark:text-zinc-500">
                          {r.course_title ? `${r.course_title} · ` : ""}
                          {fmt.date(r.submitted_at)}
                          {r.review_status
                            ? ` · ${t.reviewStatus[r.review_status.toLowerCase()] ?? r.review_status}`
                            : ""}
                        </div>
                      </div>

                      {hasNotes && (
                        <span className="shrink-0 text-xs font-semibold text-[var(--brand-600)] dark:text-[var(--brand-400)]">
                          {isOpen ? t.hideFeedback : t.showFeedback}
                        </span>
                      )}
                    </div>

                    {isOpen && hasNotes && (
                      <div className="mr-4 mb-[13px] ml-[74px] flex flex-col gap-2 rounded-[10px] border border-zinc-200 bg-[var(--brand-50)] px-3.5 py-2.5 text-[13px] leading-relaxed text-zinc-500 dark:border-zinc-800 dark:bg-[var(--brand-950)] dark:text-zinc-400">
                        {r.feedback && <Markdown content={r.feedback} dark={dark} fontSize={13} />}
                        {r.question_comments?.map((q, i) => (
                          <div key={i}>
                            <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                              {q.question} · {fmt.number(q.points_earned)}/{fmt.number(q.points_possible)}
                            </div>
                            <div className="whitespace-pre-wrap">{q.comment}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <LoadMore
            shown={results.length}
            total={total}
            paged={paged}
            formatNumber={fmt.number}
          />
        </div>
      </div>
    </>
  );
}

export default withWidgetBoundary(MyExamResults);
