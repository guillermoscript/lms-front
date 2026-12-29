import { createAdminClient } from '@/lib/supabase/admin'
import { redirect, notFound } from 'next/navigation'
import BreadcrumbComponent from '@/components/exercises/breadcrumb-component'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { IconClock, IconMessageChatbot, IconArrowLeft, IconUserCheck, IconHourglass, IconCertificate } from '@tabler/icons-react'
import Link from 'next/link'
import { cn } from '@/lib/utils'
import { PageShell } from '@/components/dashboard/page-shell'
import { getCurrentUserId } from '@/lib/supabase/tenant'
import { requireCourseAccess } from '@/lib/services/course-access-guard'
import { getFormatter, getTranslations } from 'next-intl/server'
import { parseExamFeedback } from '@/lib/exams/feedback-codes'
import { withExamAnswerKey } from '@/lib/exams/grading-secrets'
import { RetryGrading } from './retry-grading'
import { QuestionReview, OUTCOME_STYLE, type ReviewedQuestion } from './question-review'
import { outcomeFromPoints, type QuestionOutcome } from '@/lib/exams/teacher-review'

interface PageProps {
    params: Promise<{ courseId: string; examId: string }>
}

export default async function ExamResultPage({ params }: PageProps) {
    const { courseId, examId } = await params
    const supabase = createAdminClient()
    const [t, format] = await Promise.all([
        getTranslations('examResult'),
        getFormatter(),
    ])

    const userId = await getCurrentUserId()
    if (!userId) redirect('/auth/login')

    // Entitlement gate (#509). Own-submission scoping below already blocks other
    // students' work; this is what makes a tenant access cutoff apply here too.
    await requireCourseAccess(supabase, userId, parseInt(courseId))

    // Fetch complete exam data as requested by user
    const { data: examData, error } = await supabase
        .from('exams')
        .select(`
        exam_id,
        title,
        description,
        duration,
        exam_date,
        created_by,
        courses (
          title,
          course_id
        ),
        exam_questions (
          question_id,
          question_text,
          question_type,
          points,
          question_options (
            option_id,
            option_text
          )
        ),
        exam_submissions (
          submission_id,
          student_id,
          submission_date,
          ai_data,
          review_status,
          score,
          feedback,
          exam_answers (
            answer_id,
            question_id,
            answer_text,
            is_correct,
            feedback
          ),
          exam_scores (
            score_id,
            score
          ),
          exam_question_scores (
            score_id,
            question_id,
            points_earned,
            points_possible,
            is_correct,
            ai_feedback,
            ai_confidence,
            teacher_notes,
            is_overridden
          )
        )
    `)
        .eq('exam_id', parseInt(examId))
        .eq('exam_submissions.student_id', userId)
        .order('sequence', { referencedTable: 'exam_questions', ascending: true, nullsFirst: false })
        .order('question_id', { referencedTable: 'exam_questions', ascending: true })
        .single()

    if (error || !examData) {
        console.error('Error fetching exam data:', error)
        notFound()
    }

    const submission = examData.exam_submissions?.[0]
    if (!submission) {
        redirect(`/dashboard/student/courses/${courseId}/exams/${examId}`)
    }

    // The key comes from the RPC: nothing before grading, own submission only (#840).
    const { data: answerKey } = await supabase.rpc('get_exam_answer_key', {
        p_submission_id: submission.submission_id,
    })
    const examQuestions = withExamAnswerKey(examData.exam_questions ?? [], answerKey)
    examData.exam_questions = examQuestions
    type ResultQuestion = (typeof examQuestions)[number]
    type ResultOption = NonNullable<ResultQuestion['question_options']>[number]
    type QuestionScoreRow = NonNullable<NonNullable<typeof submission>['exam_question_scores']>[number]
    type AnswerRow = NonNullable<NonNullable<typeof submission>['exam_answers']>[number]

    // Check if a certificate was issued for this course
    const { data: certificate } = await supabase
        .from('certificates')
        .select('certificate_id, verification_code')
        .eq('user_id', userId)
        .eq('course_id', parseInt(courseId))
        .maybeSingle()

    const score = submission.score ?? submission.exam_scores?.[0]?.score
    const aiData = submission.ai_data as { overall_feedback?: string; summary?: string } | null
    const reviewStatus = submission.review_status as string | null
    const questionScoresByQuestionId = (submission.exam_question_scores || []).reduce(
        (acc: Record<number, QuestionScoreRow>, qs) => {
            acc[qs.question_id] = qs
            return acc
        },
        {} as Record<number, QuestionScoreRow>
    )
    const answersByQuestionId = (submission.exam_answers || []).reduce(
        (acc: Record<number, AnswerRow>, answer) => {
            acc[answer.question_id] = answer
            return acc
        },
        {} as Record<number, AnswerRow>
    )

    const firstExam = examData;
    const courseData = firstExam?.courses;
    const courseTitle = (Array.isArray(courseData) ? courseData[0]?.title : (courseData as { title?: string | null } | null | undefined)?.title) || t('courseFallback');

    const breadcrumbLinks = [
        { href: '/dashboard/student', label: t('breadcrumb.dashboard') },
        { href: `/dashboard/student/courses/${courseId}`, label: courseTitle },
        { href: `/dashboard/student/courses/${courseId}/exams`, label: t('breadcrumb.exams') },
        { href: '#', label: t('breadcrumb.results') },
    ]

    // The deterministic grading branches store a status code, not prose
    // (#725). A code is already conveyed by the status line and the outcome
    // chips, so only real prose is shown.
    const overallFeedback = aiData?.overall_feedback || aiData?.summary
    const aiSummary = parseExamFeedback(overallFeedback) ? null : overallFeedback
    const teacherSummary = reviewStatus === 'teacher_reviewed' && !parseExamFeedback(submission.feedback)
        ? (submission.feedback as string | null)?.trim()
        : null

    // Nothing is right or wrong until grading ran: the answer key is withheld.
    const ungraded = reviewStatus === null || reviewStatus === 'pending'

    const questions: ReviewedQuestion[] = examQuestions.map((question: ResultQuestion, index: number) => {
        const answer = answersByQuestionId[question.question_id]
        const qScore = questionScoresByQuestionId[question.question_id]
        const type = question.question_type as ReviewedQuestion['type']
        const answerText = answer?.answer_text ?? null
        // answer_text is the option id (multiple choice) or "true"/"false".
        const options = type === 'free_text' ? [] : (question.question_options ?? []).map((o: ResultOption) => ({
            id: o.option_id,
            text: o.option_text,
            selected: !!answerText && (String(o.option_id) === answerText || o.option_text.toLowerCase() === answerText.toLowerCase()),
            correct: !!o.is_correct,
        }))
        const selected = options.find((o) => o.selected)
        // A teacher's grade wins: the parked row keeps ai_confidence = 0 (#674).
        const teacherGraded = !!qScore?.is_overridden
        const waiting = ungraded || (type === 'free_text' && !teacherGraded && (!qScore?.ai_feedback || qScore?.ai_confidence === 0))

        let outcome: QuestionOutcome
        if (waiting) outcome = 'pending'
        else if (teacherGraded || (type === 'free_text' && qScore)) outcome = outcomeFromPoints(qScore.points_earned, qScore.points_possible)
        else outcome = (selected ? selected.correct : qScore?.is_correct ?? answer?.is_correct) ? 'correct' : 'incorrect'

        const teacherComment = qScore?.teacher_notes?.trim() || null
        const stored = qScore?.ai_feedback || answer?.feedback
        const aiComment = !waiting && !parseExamFeedback(stored) && stored !== teacherComment ? stored || null : null
        const correctAnswer = !waiting && !options.some((o) => o.correct) && type !== 'free_text'
            ? question.correct_answer ?? null
            : null

        return {
            id: question.question_id,
            number: index + 1,
            type,
            text: question.question_text,
            outcome,
            points: qScore && !waiting
                ? { earned: Number(qScore.points_earned), possible: Number(qScore.points_possible) }
                : null,
            options,
            answer: answerText,
            correctAnswer,
            teacherComment,
            aiComment,
            teacherGraded,
        }
    })

    const counts = (['correct', 'partial', 'incorrect', 'pending'] as const)
        .map((outcome) => ({ outcome, count: questions.filter((q) => q.outcome === outcome).length }))
        .filter((c) => c.count > 0)
    const scored = questions.every((q) => q.points)
        ? questions.reduce(
            (sum, q) => ({ earned: sum.earned + q.points!.earned, possible: sum.possible + q.points!.possible }),
            { earned: 0, possible: 0 },
        )
        : null

    return (
        <PageShell variant="wide">
            <BreadcrumbComponent links={breadcrumbLinks} />

            {/* Score */}
            <Card>
                <CardContent className="flex flex-col gap-6 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-2">
                        <h1 className="text-2xl font-bold sm:text-3xl">{examData.title}</h1>
                        <p className="flex items-center gap-2 text-sm text-muted-foreground">
                            <IconClock className="h-4 w-4" aria-hidden="true" />
                            {t('completedOn', { date: format.dateTime(new Date(submission.submission_date), { dateStyle: 'long' }) })}
                        </p>
                        <ul className="flex flex-wrap gap-2 pt-1">
                            {counts.map(({ outcome, count }) => (
                                <li key={outcome}>
                                    <Badge variant="outline" className={OUTCOME_STYLE[outcome].chip}>
                                        {t(`summary.${outcome}`, { count })}
                                    </Badge>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <div className="sm:text-right">
                        <p className="text-sm font-medium text-muted-foreground">{t('finalScore')}</p>
                        {/* Ungraded shows as ungraded, not as 0% (PRODUCT.md principle 5). */}
                        {score == null ? (
                            <>
                                <p className="text-5xl font-bold" aria-label={t('notGradedYet')}>—</p>
                                <p className="text-sm text-muted-foreground">{t('notGradedYet')}</p>
                            </>
                        ) : (
                            <p className="text-5xl font-bold tabular-nums">{Math.round(score)}%</p>
                        )}
                        {scored && <p className="text-sm text-muted-foreground tabular-nums">{t('points', scored)}</p>}
                    </div>
                </CardContent>
            </Card>

            {/* Review Status Banner */}
            {(reviewStatus === null || reviewStatus === 'pending') && (
                <RetryGrading examId={examData.exam_id} submissionId={submission.submission_id} />
            )}

            {reviewStatus === 'pending_teacher_review' && (
                <Card className="border-2 border-warning/30 shadow-lg overflow-hidden bg-warning/10">
                    <CardContent className="p-4 sm:p-6 flex items-start sm:items-center gap-3 sm:gap-4">
                        <div className="p-2.5 sm:p-3 bg-warning/15 rounded-xl text-warning shrink-0">
                            <IconHourglass className="h-5 w-5 sm:h-7 sm:w-7" />
                        </div>
                        <div>
                            <h3 className="font-bold text-lg text-warning">{t('pendingReview.title')}</h3>
                            <p className="text-warning text-sm">
                                {t('pendingReview.description')}
                            </p>
                        </div>
                    </CardContent>
                </Card>
            )}

            {reviewStatus === 'ai_reviewed' && (
                <Card className="border-2 border-success/30 shadow-lg overflow-hidden bg-success/10">
                    <CardContent className="p-4 sm:p-6 flex items-start sm:items-center gap-3 sm:gap-4">
                        <div className="p-2.5 sm:p-3 bg-success/15 rounded-xl text-success shrink-0">
                            <IconMessageChatbot className="h-5 w-5 sm:h-7 sm:w-7" />
                        </div>
                        <div>
                            <h3 className="font-bold text-lg text-success">{t('aiReviewed.title')}</h3>
                            <p className="text-success text-sm">
                                {t('aiReviewed.description')}
                            </p>
                        </div>
                    </CardContent>
                </Card>
            )}

            {reviewStatus === 'teacher_reviewed' && (
                <Card className="border-2 border-primary/25 shadow-lg overflow-hidden bg-brand-tint">
                    <CardContent className="p-4 sm:p-6 flex items-start sm:items-center gap-3 sm:gap-4">
                        <div className="p-2.5 sm:p-3 bg-brand-tint rounded-xl text-brand-text shrink-0">
                            <IconUserCheck className="h-5 w-5 sm:h-7 sm:w-7" />
                        </div>
                        <div>
                            <h3 className="font-bold text-lg text-brand-text">{t('teacherReviewed.title')}</h3>
                            <p className="text-brand-text text-sm">
                                {t('teacherReviewed.description')}
                            </p>
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* Certificate Banner */}
            {certificate && (
                <Card className="border-2 border-success/30 shadow-lg overflow-hidden bg-success/10">
                    <CardContent className="p-4 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-4">
                        <div className="p-2.5 sm:p-3 bg-success/15 rounded-xl text-success shrink-0">
                            <IconCertificate className="h-5 w-5 sm:h-7 sm:w-7" />
                        </div>
                        <div className="flex-1">
                            <h3 className="font-bold text-lg text-success">{t('certificate.title')}</h3>
                            <p className="text-success text-sm">
                                {t('certificate.description')}
                            </p>
                        </div>
                        <Link href={`/verify/${certificate.verification_code}`}>
                            <Button variant="outline" className="border-success/30 text-success hover:bg-success/10 font-bold gap-2 whitespace-nowrap">
                                <IconCertificate className="h-4 w-4" />
                                {t('certificate.view')}
                            </Button>
                        </Link>
                    </CardContent>
                </Card>
            )}

            {teacherSummary && (
                <Card className="border-primary/25 bg-brand-tint">
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg text-brand-text">
                            <IconUserCheck className="h-5 w-5" aria-hidden="true" />
                            {t('generalFeedback')}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <p className="max-w-prose whitespace-pre-wrap leading-relaxed">{teacherSummary}</p>
                    </CardContent>
                </Card>
            )}

            {aiSummary && (
                <Card>
                    <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-base">
                            <IconMessageChatbot className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                            {t('aiAnalysis.title')}
                        </CardTitle>
                    </CardHeader>
                    <CardContent>
                        <p className="max-w-prose whitespace-pre-wrap leading-relaxed">{aiSummary}</p>
                    </CardContent>
                </Card>
            )}

            <section className="space-y-4">
                <h2 className="text-xl font-bold">{t('detailedReview')}</h2>
                <nav aria-label={t('detailedReview')} className="flex flex-wrap gap-2">
                    {questions.map((q) => (
                        <a
                            key={q.id}
                            href={`#question-${q.id}`}
                            aria-label={`${t('question', { number: q.number })}: ${q.outcome === 'pending' ? t('questionPending.title') : t(`outcome.${q.outcome}`)}`}
                            className={cn('flex h-10 w-10 items-center justify-center rounded-lg border text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring', OUTCOME_STYLE[q.outcome].chip)}
                        >
                            {q.number}
                        </a>
                    ))}
                </nav>
                {questions.map((q) => (
                    <QuestionReview key={q.id} question={q} />
                ))}
            </section>

            {/* Footer Actions */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3 sm:gap-4 pt-6 sm:pt-10">
                <Link href={`/dashboard/student/courses/${courseId}/exams`}>
                    <Button variant="outline" size="lg" className="w-full sm:w-auto gap-2 font-bold py-5 sm:py-6 px-6 sm:px-8">
                        <IconArrowLeft size={18} />
                        {t('viewAllAssessments')}
                    </Button>
                </Link>
                <Link href={`/dashboard/student/courses/${courseId}`}>
                    <Button size="lg" className="w-full sm:w-auto font-bold py-5 sm:py-6 px-6 sm:px-8 bg-primary hover:shadow-xl hover:shadow-primary/20">
                        {t('continueLearning')}
                    </Button>
                </Link>
            </div>
        </PageShell>
    )
}
