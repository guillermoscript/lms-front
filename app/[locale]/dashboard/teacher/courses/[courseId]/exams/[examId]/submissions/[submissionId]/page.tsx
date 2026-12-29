import { createClient } from '@/lib/supabase/server'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { SubmissionReview } from '@/components/teacher/submission-review'
import { PageShell, PageHeader } from '@/components/dashboard/page-shell'
import { getUserRole } from '@/lib/supabase/get-user-role'
import {getCurrentTenantId, getCurrentUserId } from '@/lib/supabase/tenant'
import { describeExamFeedback, parseExamFeedback } from '@/lib/exams/feedback-codes'
import { EXAM_GRADING_SECRETS_EMBED, withExamGradingSecrets } from '@/lib/exams/grading-secrets'

/** The stored value when it is the teacher's own prose, empty when it is a status code. */
function teacherOwnFeedback(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return ''
  return parseExamFeedback(value) ? '' : value
}

export default async function SubmissionDetailPage({ params }: { params: Promise<{ courseId: string; examId: string; submissionId: string }> }) {
  const supabase = await createClient()
  const tenantId = await getCurrentTenantId()
  const t = await getTranslations('dashboard.teacher')
  const tFeedback = await getTranslations('examResult.feedback')
  const userId = await getCurrentUserId()
  if (!userId) return notFound()

  const { courseId, examId, submissionId } = await params

  // Fetch submission with student info
  const { data: rawSubmission } = await supabase
    .from('exam_submissions')
    .select('*')
    .eq('submission_id', submissionId)
    .eq('tenant_id', tenantId)
    .single()

  if (!rawSubmission) return notFound()

  // Fetch all related data in parallel
  const [{ data: student }, { data: questions }, { data: answers }, { data: questionScores }, { data: examScores }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name')
      .eq('id', rawSubmission.student_id)
      .single(),
    supabase
      .from('exam_questions')
      .select(`
        question_id,
        question_text,
        question_type,
        points,
        question_options (
          option_id,
          option_text
        ),
        ${EXAM_GRADING_SECRETS_EMBED}
      `)
      .eq('exam_id', parseInt(examId))
      // exam_questions has no tenant_id column; isolation is enforced by RLS
      // via the parent exam (already validated above).
      .order('sequence', { ascending: true, nullsFirst: false })
      .order('question_id', { ascending: true }),
    supabase
      .from('exam_answers')
      .select('*')
      .eq('submission_id', parseInt(submissionId)),
    supabase
      .from('exam_question_scores')
      .select('*')
      .eq('submission_id', parseInt(submissionId)),
    supabase
      .from('exam_scores')
      .select('*')
      .eq('submission_id', parseInt(submissionId)),
  ])

  // Build per-question data combining questions, answers, and AI scores
  const questionData = (questions || []).map((raw) => {
    const q = withExamGradingSecrets(raw)
    const answer = answers?.find(a => a.question_id === q.question_id)
    const qScore = questionScores?.find(qs => qs.question_id === q.question_id)

    return {
      question_id: q.question_id,
      question_text: q.question_text,
      question_type: q.question_type,
      points_possible: q.points || 10,
      ai_grading_criteria: q.ai_grading_criteria,
      expected_keywords: q.expected_keywords,
      options: q.question_options || [],
      // Answer
      answer_text: answer?.answer_text || '',
      answer_is_correct: answer?.is_correct,
      answer_feedback: answer?.feedback,
      // AI/Teacher scoring
      score_id: qScore?.score_id,
      // The grader parks free text at 0 / confidence 0: that is "ungraded".
      points_earned: q.question_type === 'free_text' && !qScore?.is_overridden && qScore?.ai_confidence === 0
        ? null
        : qScore?.points_earned ?? null,
      is_correct: qScore?.is_correct ?? answer?.is_correct ?? null,
      ai_feedback: qScore?.ai_feedback || '',
      ai_confidence: qScore?.ai_confidence ?? null,
      teacher_notes: qScore?.teacher_notes || '',
      is_overridden: qScore?.is_overridden || false,
    }
  })

  // Only the course author or a tenant admin may grade (the save action
  // enforces the same rule).
  const { data: exam } = await supabase
    .from('exams')
    .select('course_id, courses!inner(author_id)')
    .eq('exam_id', rawSubmission.exam_id)
    .eq('tenant_id', tenantId)
    .single()
  const course = exam?.courses as unknown as { author_id: string } | undefined
  if (!course || (course.author_id !== userId && (await getUserRole()) !== 'admin')) return notFound()

  const submission = {
    submission_id: rawSubmission.submission_id,
    exam_id: rawSubmission.exam_id,
    status: rawSubmission.review_status || 'pending',
    submitted_at: rawSubmission.submission_date,
    final_score: examScores?.[0]?.score ?? rawSubmission.score ?? null,
    // Only the teacher's own prose pre-fills the general comment: never the
    // AI's summary nor a stored status code (#725).
    teacher_feedback: teacherOwnFeedback(rawSubmission.feedback),
  }

  const questionsForReview = questionData.map((q) => ({
    id: q.question_id,
    question_type: q.question_type,
    question_text: q.question_text,
    points_possible: q.points_possible,
    points_earned: q.points_earned,
    teacher_notes: q.teacher_notes,
    answer_text: q.answer_text,
    ai_grading_criteria: q.ai_grading_criteria,
    expected_keywords: q.expected_keywords,
    ai_confidence: q.ai_confidence,
    // Stored codes (#725) are translated; real AI prose passes through.
    ai_feedback: describeExamFeedback(q.ai_feedback, tFeedback, {
      correctAnswer: (q.options || []).find((o) => o.is_correct)?.option_text ?? null,
    }),
    options: (q.options || []).map((o) => ({
      id: o.option_id,
      option_text: o.option_text,
      is_correct: o.is_correct,
    })),
  }))

  return (
    <PageShell variant="form">
      <PageHeader
        back={{
          href: `/dashboard/teacher/courses/${courseId}/exams/${examId}/submissions`,
          label: t('submissions.backToSubmissions'),
        }}
        title={student?.full_name || t('manageCourse.studentList.unknownStudent')}
      />

      <SubmissionReview submission={submission} questions={questionsForReview} />
    </PageShell>
  )
}
