-- Tell the student when a teacher has reviewed their exam. A trigger, because
-- the grade is written from the web action and from the MCP server.
--
-- Fires once per review: re-saving an already reviewed submission is silent, a
-- retake that is reviewed again notifies again. The email is sent later by
-- /api/cron/send-pushes, which also delivers the push for this row.

CREATE OR REPLACE FUNCTION public.notify_exam_graded()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _exam    record;
  _locale  text;
  _id      bigint;
BEGIN
  SELECT e.title, e.course_id, c.tenant_id INTO _exam
    FROM public.exams e
    JOIN public.courses c ON c.course_id = e.course_id
   WHERE e.exam_id = NEW.exam_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  -- The school's digest language; Spanish when it never chose one.
  SELECT CASE WHEN setting_value ->> 'locale' = 'en' THEN 'en' ELSE 'es' END INTO _locale
    FROM public.tenant_settings
   WHERE tenant_id = _exam.tenant_id AND setting_key = 'daily_digest';
  _locale := coalesce(_locale, 'es');

  INSERT INTO public.notifications
    (title, content, notification_type, priority, target_type, target_user_ids,
     target_course_id, status, sent_at, tenant_id, metadata)
  VALUES (
    CASE _locale WHEN 'en' THEN 'Your exam has been graded' ELSE 'Tu examen ya está calificado' END,
    CASE _locale
      WHEN 'en' THEN 'Your grade and feedback for "' || _exam.title || '" are ready.'
      ELSE 'Ya puedes ver tu nota y los comentarios de «' || _exam.title || '».'
    END,
    'success', 'high', 'user', ARRAY[NEW.student_id], _exam.course_id, 'sent', now(), _exam.tenant_id,
    jsonb_build_object(
      'kind', 'exam_graded',
      'locale', _locale,
      'exam_id', NEW.exam_id,
      'exam_title', _exam.title,
      'course_id', _exam.course_id,
      'url', '/dashboard/student/courses/' || _exam.course_id || '/exams/' || NEW.exam_id || '/result'
    )
  )
  RETURNING id INTO _id;

  INSERT INTO public.user_notifications (notification_id, user_id) VALUES (_id, NEW.student_id);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- A notice must never stop a grade from being saved.
  RAISE WARNING 'notify_exam_graded failed: %', SQLERRM;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_exam_graded() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_notify_exam_graded ON public.exam_submissions;
CREATE TRIGGER trigger_notify_exam_graded
  AFTER UPDATE OF review_status ON public.exam_submissions
  FOR EACH ROW
  WHEN (NEW.review_status = 'teacher_reviewed' AND OLD.review_status IS DISTINCT FROM 'teacher_reviewed')
  EXECUTE FUNCTION public.notify_exam_graded();
