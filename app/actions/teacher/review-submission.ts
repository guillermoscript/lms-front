'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getCurrentTenantId, getCurrentUserId } from '@/lib/supabase/tenant'
import { getUserRole } from '@/lib/supabase/get-user-role'
import { totalScore } from '@/lib/exams/teacher-review'

export interface ReviewInput {
  submissionId: number
  feedback: string
  questions: { questionId: number; points: number | null; comment: string }[]
}

export type ReviewResult =
  | { success: true; score: number }
  | { success: false; error: 'forbidden' | 'ungraded' | 'failed' }

/**
 * Saves a teacher's review: points and a comment per question, plus a general
 * comment. Only the course author or a tenant admin may grade.
 */
export async function saveSubmissionReview(input: ReviewInput): Promise<ReviewResult> {
  const [userId, tenantId, role] = await Promise.all([
    getCurrentUserId(),
    getCurrentTenantId(),
    getUserRole(),
  ])
  if (!userId || (role !== 'teacher' && role !== 'admin')) return { success: false, error: 'forbidden' }

  const admin = createAdminClient()
  const { data: submission } = await admin
    .from('exam_submissions')
    .select('submission_id, exam_id, student_id, exams!inner(course_id, courses!inner(author_id, tenant_id))')
    .eq('submission_id', input.submissionId)
    .eq('tenant_id', tenantId)
    .single()

  const exam = submission?.exams as unknown as
    | { course_id: number; courses: { author_id: string; tenant_id: string } }
    | undefined
  if (!submission || !exam || exam.courses.tenant_id !== tenantId) return { success: false, error: 'forbidden' }
  if (role !== 'admin' && exam.courses.author_id !== userId) return { success: false, error: 'forbidden' }

  // The exam, not the client, decides which questions exist and what they are worth.
  const { data: questions, error: questionsError } = await admin
    .from('exam_questions')
    .select('question_id, points')
    .eq('exam_id', submission.exam_id)
  if (questionsError || !questions) return { success: false, error: 'failed' }

  const byId = new Map(input.questions.map((q) => [q.questionId, q]))
  const graded = questions.map((q) => {
    const possible = Number(q.points) || 10
    const entry = byId.get(q.question_id)
    const points =
      entry?.points == null || !Number.isFinite(entry.points)
        ? null
        : Math.min(Math.max(entry.points, 0), possible)
    return { questionId: q.question_id, possible, points, comment: entry?.comment.trim() || null }
  })

  const score = totalScore(graded)
  if (score == null) return { success: false, error: 'ungraded' }

  const now = new Date().toISOString()
  const feedback = input.feedback.trim() || null

  const { error: scoresError } = await admin.from('exam_question_scores').upsert(
    graded.map((q) => ({
      submission_id: submission.submission_id,
      question_id: q.questionId,
      points_earned: q.points as number,
      points_possible: q.possible,
      is_correct: (q.points as number) >= q.possible,
      teacher_id: userId,
      teacher_notes: q.comment,
      is_overridden: true,
      reviewed_at: now,
    })),
    { onConflict: 'submission_id,question_id' },
  )
  if (scoresError) return { success: false, error: 'failed' }

  for (const q of graded) {
    const { error } = await admin
      .from('exam_answers')
      .update({ is_correct: (q.points as number) >= q.possible })
      .eq('submission_id', submission.submission_id)
      .eq('question_id', q.questionId)
    if (error) return { success: false, error: 'failed' }
  }

  const { error: examScoreError } = await admin.from('exam_scores').upsert(
    {
      submission_id: submission.submission_id,
      student_id: submission.student_id,
      exam_id: submission.exam_id,
      score,
      feedback,
      teacher_id: userId,
      is_overridden: true,
      reviewed_at: now,
    },
    { onConflict: 'submission_id,student_id,exam_id' },
  )
  if (examScoreError) return { success: false, error: 'failed' }

  // Last: this is what flips the student's page to "reviewed by your teacher".
  const { error: submissionError } = await admin
    .from('exam_submissions')
    .update({ score, feedback, review_status: 'teacher_reviewed', requires_attention: false, evaluated_at: now })
    .eq('submission_id', submission.submission_id)
  if (submissionError) return { success: false, error: 'failed' }

  const base = `/dashboard/teacher/courses/${exam.course_id}/exams/${submission.exam_id}/submissions`
  revalidatePath(base)
  revalidatePath(`${base}/${submission.submission_id}`)
  revalidatePath(`/dashboard/student/courses/${exam.course_id}/exams/${submission.exam_id}/result`)

  return { success: true, score }
}
