import type { SchoolBrand } from '@/lib/themes/school-brand'
import { escapeHtml, schoolButton, schoolHeadingStyle, schoolLogoHeader } from './school-brand-parts'

export interface ExamGradedData {
  locale: 'en' | 'es'
  examTitle: string
  resultUrl: string
  brand: SchoolBrand
}

const COPY = {
  en: {
    subject: (exam: string) => `Your exam has been graded: ${exam}`,
    heading: 'Your exam has been graded',
    body: (exam: string) => `Your grade and feedback for <strong>${exam}</strong> are ready.`,
    button: 'See my result',
  },
  es: {
    subject: (exam: string) => `Tu examen ya está calificado: ${exam}`,
    heading: 'Tu examen ya está calificado',
    body: (exam: string) => `Ya puedes ver tu nota y los comentarios de <strong>${exam}</strong>.`,
    button: 'Ver mi resultado',
  },
}

export function examGradedTemplate(data: ExamGradedData): { subject: string; html: string } {
  const copy = COPY[data.locale]
  return {
    subject: copy.subject(data.examTitle),
    html: `<!DOCTYPE html>
<html lang="${data.locale}">
<body style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1a1a1a">
  ${schoolLogoHeader(data.brand)}
  <h2 style="${schoolHeadingStyle(data.brand)}">${copy.heading}</h2>
  <p>${copy.body(escapeHtml(data.examTitle))}</p>
  <p style="margin:32px 0">${schoolButton(data.brand, escapeHtml(data.resultUrl), copy.button)}</p>
  <p style="color:#999;font-size:12px">${escapeHtml(data.brand.name)}</p>
</body>
</html>`,
  }
}
