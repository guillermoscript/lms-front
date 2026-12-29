import { IconCheck, IconX, IconHourglass, IconCircleHalf2, IconUserCheck, IconMessageChatbot } from '@tabler/icons-react'
import { getTranslations } from 'next-intl/server'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type { QuestionOutcome } from '@/lib/exams/teacher-review'

export const OUTCOME_STYLE = {
  correct: { icon: IconCheck, chip: 'border-success/40 bg-success/10 text-success', edge: 'border-l-success' },
  partial: { icon: IconCircleHalf2, chip: 'border-warning/40 bg-warning/10 text-warning', edge: 'border-l-warning' },
  incorrect: { icon: IconX, chip: 'border-destructive/40 bg-destructive/10 text-destructive', edge: 'border-l-destructive' },
  pending: { icon: IconHourglass, chip: 'border-border bg-muted text-muted-foreground', edge: 'border-l-border' },
} satisfies Record<QuestionOutcome, { icon: typeof IconCheck; chip: string; edge: string }>

export interface ReviewedQuestion {
  id: number
  number: number
  type: 'multiple_choice' | 'true_false' | 'free_text'
  text: string
  outcome: QuestionOutcome
  points: { earned: number; possible: number } | null
  options: { id: number; text: string; selected: boolean; correct: boolean }[]
  answer: string | null
  /** Shown only when no option is flagged as the right one. */
  correctAnswer: string | null
  teacherComment: string | null
  aiComment: string | null
  teacherGraded: boolean
}

export async function QuestionReview({ question }: { question: ReviewedQuestion }) {
  const t = await getTranslations('examResult')
  const style = OUTCOME_STYLE[question.outcome]
  const Icon = style.icon

  return (
    <Card id={`question-${question.id}`} className={cn('scroll-mt-20 border-l-4', style.edge)}>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-muted-foreground">
            {t('question', { number: question.number })} · {t(`questionType.${question.type}`)}
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={cn('gap-1', style.chip)}>
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {question.outcome === 'pending' ? t('questionPending.title') : t(`outcome.${question.outcome}`)}
            </Badge>
            {question.points && (
              <Badge variant="secondary" className="tabular-nums">
                {t('points', question.points)}
              </Badge>
            )}
          </span>
        </div>
        <h3 className="text-base font-semibold leading-snug sm:text-lg">{question.text}</h3>
      </CardHeader>
      <CardContent className="space-y-4">
        {question.options.length > 0 ? (
          <ul className="space-y-2">
            {question.options.map((option) => (
              <li
                key={option.id}
                className={cn(
                  'flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center sm:justify-between',
                  option.correct && 'border-success/50 bg-success/10',
                  option.selected && !option.correct && question.outcome !== 'pending' && 'border-destructive/50 bg-destructive/10',
                  option.selected && question.outcome === 'pending' && 'border-primary/50 bg-muted',
                )}
              >
                <span className={cn(option.selected || option.correct ? 'font-medium' : 'text-muted-foreground')}>
                  {option.text}
                </span>
                {(option.selected || option.correct) && (
                  <span className="flex shrink-0 flex-wrap gap-2">
                    {option.selected && <Badge variant="outline">{t('yourChoice')}</Badge>}
                    {option.correct && <Badge className="bg-success text-success-foreground">{t('correct')}</Badge>}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg bg-muted p-4">
            <p className="mb-1 text-xs font-semibold text-muted-foreground">{t('yourSubmission')}</p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{question.answer || t('noAnswer')}</p>
          </div>
        )}

        {question.correctAnswer && (
          <p className="text-sm">
            <span className="font-semibold">{t('correctAnswer')}:</span> {question.correctAnswer}
          </p>
        )}

        {question.teacherComment && (
          <div className="rounded-lg border border-primary/25 bg-brand-tint p-4">
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-brand-text">
              <IconUserCheck className="h-4 w-4" aria-hidden="true" />
              {t('teacherFeedback')}
            </p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{question.teacherComment}</p>
          </div>
        )}

        {question.aiComment && (
          <div className="rounded-lg border bg-muted/40 p-4">
            <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              <IconMessageChatbot className="h-4 w-4" aria-hidden="true" />
              {t('aiFeedback')}
            </p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{question.aiComment}</p>
          </div>
        )}

        {question.teacherGraded && (
          <p className="text-xs text-muted-foreground">{t('teacherReviewedBadge')}</p>
        )}

        {question.outcome === 'pending' && (
          <p className="text-sm text-muted-foreground">{t('questionPending.description')}</p>
        )}
      </CardContent>
    </Card>
  )
}
