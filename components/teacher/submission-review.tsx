'use client'

import { useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  IconCheck,
  IconX,
  IconRobot,
  IconMessage,
  IconLoader2,
  IconHourglass,
} from '@tabler/icons-react'
import { cn } from '@/lib/utils'
import { SaveSubmissionAsTest } from '@/components/teacher/ai-evals/save-submission-as-test'
import { saveSubmissionReview } from '@/app/actions/teacher/review-submission'
import { outcomeFromPoints, totalScore, type QuestionOutcome } from '@/lib/exams/teacher-review'

interface ReviewSubmission {
  submission_id: number
  exam_id: number
  status: string
  submitted_at: string
  final_score: number | null
  teacher_feedback?: string
}

export interface ReviewQuestion {
  id: number
  question_type: string
  question_text: string
  points_possible: number
  answer_text?: string
  ai_feedback?: string
  ai_grading_criteria?: string | null
  expected_keywords?: string[] | null
  ai_confidence?: number | null
  options?: { id: number; option_text: string; is_correct?: boolean | null }[]
  points_earned: number | null
  teacher_notes: string
}

interface SubmissionReviewProps {
  submission: ReviewSubmission
  questions: ReviewQuestion[]
}

interface Draft {
  points: string
  comment: string
}

const OUTCOME_BORDER: Record<QuestionOutcome, string> = {
  correct: 'border-l-success',
  partial: 'border-l-warning',
  incorrect: 'border-l-destructive',
  pending: 'border-l-border',
}

const toPoints = (value: string) => {
  const n = Number(value)
  return value.trim() === '' || !Number.isFinite(n) ? null : n
}

export function SubmissionReview({ submission, questions }: SubmissionReviewProps) {
  const t = useTranslations('dashboard.teacher.submissionReview')
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const [saving, startSaving] = useTransition()
  const [feedback, setFeedback] = useState(submission.teacher_feedback || '')
  const [drafts, setDrafts] = useState<Record<number, Draft>>(() =>
    Object.fromEntries(
      questions.map((q) => [q.id, { points: q.points_earned?.toString() ?? '', comment: q.teacher_notes }]),
    ),
  )

  const update = (id: number, patch: Partial<Draft>) =>
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...patch } }))

  const graded = questions.map((q) => ({ points: toPoints(drafts[q.id].points), possible: q.points_possible }))
  const ungraded = graded.filter((q) => q.points == null).length
  const liveScore = totalScore(graded)
  const shownScore = liveScore ?? submission.final_score

  const handleSave = () => {
    startSaving(async () => {
      const result = await saveSubmissionReview({
        submissionId: submission.submission_id,
        feedback,
        questions: questions.map((q) => ({
          questionId: q.id,
          points: toPoints(drafts[q.id].points),
          comment: drafts[q.id].comment,
        })),
      }).catch(() => ({ success: false as const, error: 'failed' as const }))

      if (result.success) {
        toast.success(t('finalReview.saveSuccess'))
        router.push(pathname.slice(0, pathname.lastIndexOf('/')))
      } else {
        toast.error(t(result.error === 'forbidden' ? 'finalReview.forbidden' : 'finalReview.saveError'))
      }
    })
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-xl border bg-muted/30 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="text-xl font-bold">{t('header.title')}</h2>
          <Badge variant="secondary">
            {t(
              submission.status === 'teacher_reviewed'
                ? 'status.teacherReviewed'
                : submission.status === 'ai_reviewed'
                  ? 'status.aiReviewed'
                  : 'status.pending',
            )}
          </Badge>
          <p className="text-sm text-muted-foreground">
            {t('header.submittedOn', { date: new Date(submission.submitted_at).toLocaleDateString(locale) })}
          </p>
        </div>
        <div className="text-left sm:text-right">
          <p className="text-xs font-semibold text-muted-foreground">{t('header.finalScore')}</p>
          <p className="text-3xl font-bold tabular-nums">{shownScore == null ? '—' : `${Math.round(shownScore)}%`}</p>
        </div>
      </div>

      {submission.status === 'teacher_reviewed' && questions.some((q) => q.question_type === 'free_text') && (
        <SaveSubmissionAsTest examId={submission.exam_id} submissionId={submission.submission_id} submittedAt={submission.submitted_at} />
      )}

      {questions.map((q, idx) => {
        const draft = drafts[q.id]
        const points = toPoints(draft.points)
        const outcome = outcomeFromPoints(points, q.points_possible)
        const answer = String(q.answer_text ?? '').toLowerCase()

        return (
          <Card key={q.id} className={cn('border-l-4', OUTCOME_BORDER[outcome])}>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                {t('questions.questionLabel', { index: idx + 1 })}
                {outcome === 'pending' && (
                  <Badge variant="outline" className="border-warning/30 bg-warning/10 text-warning">
                    <IconHourglass className="mr-1 h-3 w-3" />
                    {t('questions.needsGradingBadge')}
                  </Badge>
                )}
              </div>
              <CardTitle className="text-base leading-snug">{q.question_text}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {q.question_type === 'free_text' ? (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">{t('questions.studentAnswerLabel')}</p>
                  <p className="mt-1 whitespace-pre-wrap rounded-lg bg-muted p-4 text-sm leading-relaxed">
                    {q.answer_text || <span className="italic text-muted-foreground">{t('questions.noAnswerProvided')}</span>}
                  </p>
                  {q.ai_grading_criteria && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      <span className="font-semibold">{t('questions.gradingCriteria')}:</span> {q.ai_grading_criteria}
                    </p>
                  )}
                  {!!q.expected_keywords?.length && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      <span className="font-semibold">{t('questions.expectedKeywords')}:</span> {q.expected_keywords.join(', ')}
                    </p>
                  )}
                </div>
              ) : (
                <ul className="space-y-2">
                  {q.options?.map((opt) => {
                    // answer_text is the option id (multiple choice) or "true"/"false" (#674).
                    const selected = answer !== '' && (String(opt.id) === answer || opt.option_text.toLowerCase() === answer)
                    return (
                      <li
                        key={opt.id}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg border p-3 text-sm',
                          opt.is_correct ? 'border-success/40 bg-success/10' : selected ? 'border-destructive/40 bg-destructive/10' : 'bg-muted/30',
                        )}
                      >
                        <span className="font-medium">{opt.option_text}</span>
                        <span className="flex shrink-0 gap-2">
                          {selected && <Badge variant="outline">{t('questions.selectedBadge')}</Badge>}
                          {opt.is_correct && <Badge className="bg-success text-success-foreground">{t('questions.correctBadge')}</Badge>}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              )}

              {q.ai_feedback && (
                <div className="rounded-lg border bg-muted/40 p-3">
                  <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                    <IconRobot className="h-4 w-4" />
                    {t('aiFeedback.title')}
                    {q.ai_confidence != null && (
                      <span>· {t('aiFeedback.confidence', { confidence: (q.ai_confidence * 100).toFixed(0) })}</span>
                    )}
                  </p>
                  <p className="text-sm leading-relaxed">{q.ai_feedback}</p>
                </div>
              )}

              <div className="space-y-3 border-t pt-4">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-28">
                    <Label htmlFor={`points-${q.id}`}>{t('teacherOverride.pointsEarnedLabel')}</Label>
                    <Input
                      id={`points-${q.id}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={q.points_possible}
                      step="any"
                      value={draft.points}
                      onChange={(e) => update(q.id, { points: e.target.value })}
                    />
                  </div>
                  <span className="pb-2 text-sm text-muted-foreground">/ {q.points_possible}</span>
                  <Button type="button" variant="outline" onClick={() => update(q.id, { points: String(q.points_possible) })}>
                    <IconCheck className="mr-1 h-4 w-4 text-success" />
                    {t('teacherOverride.correctButton')}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => update(q.id, { points: '0' })}>
                    <IconX className="mr-1 h-4 w-4 text-destructive" />
                    {t('teacherOverride.incorrectButton')}
                  </Button>
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`comment-${q.id}`}>{t('teacherOverride.teacherNotesLabel')}</Label>
                  <Textarea
                    id={`comment-${q.id}`}
                    value={draft.comment}
                    onChange={(e) => update(q.id, { comment: e.target.value })}
                    placeholder={t('teacherOverride.teacherNotesPlaceholder')}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        )
      })}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <IconMessage className="h-5 w-5 text-brand-text" />
            {t('finalReview.title')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="general-feedback">{t('finalReview.teacherFeedbackLabel')}</Label>
            <Textarea
              id="general-feedback"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder={t('finalReview.teacherFeedbackPlaceholder')}
              rows={5}
            />
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground" role="status">
              {ungraded > 0 ? t('finalReview.ungraded', { count: ungraded }) : t('finalReview.finalNotice')}
            </p>
            <Button onClick={handleSave} disabled={saving || ungraded > 0}>
              {saving && <IconLoader2 className="mr-2 h-4 w-4 motion-safe:animate-spin" />}
              {t('finalReview.saveReviewButton')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
