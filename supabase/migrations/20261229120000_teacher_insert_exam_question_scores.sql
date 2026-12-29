-- Course authors could UPDATE per-question scores but not INSERT them, so a
-- teacher grading over MCP (user client, under RLS) failed on a question the
-- grader had not scored.
DROP POLICY IF EXISTS "Teachers can insert exam question scores for their courses" ON public.exam_question_scores;
CREATE POLICY "Teachers can insert exam question scores for their courses"
  ON public.exam_question_scores FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exam_submissions es
      JOIN public.exams e ON e.exam_id = es.exam_id
      JOIN public.courses c ON c.course_id = e.course_id
      WHERE es.submission_id = exam_question_scores.submission_id
        AND es.tenant_id = public.get_tenant_id()
        AND c.author_id = (SELECT auth.uid())
    )
  );
