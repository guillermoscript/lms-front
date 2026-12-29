import { redirect } from 'next/navigation'

interface PageProps {
  params: Promise<{ courseId: string; examId: string }>
}

/** One review screen: the result page. Kept so old links still resolve. */
export default async function ExamReviewPage({ params }: PageProps) {
  const { courseId, examId } = await params
  redirect(`/dashboard/student/courses/${courseId}/exams/${examId}/result`)
}
