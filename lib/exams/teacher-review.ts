/**
 * Teacher review rules shared by the grading screen, the save action and the
 * student's result page. Pure module (no DB, no next-intl).
 */

export type QuestionOutcome = 'correct' | 'partial' | 'incorrect' | 'pending'

/** `null` points means nobody graded it — never the same thing as zero. */
export function outcomeFromPoints(
  earned: number | null | undefined,
  possible: number,
): QuestionOutcome {
  if (earned == null) return 'pending'
  if (earned >= possible) return 'correct'
  return earned > 0 ? 'partial' : 'incorrect'
}

export interface GradedPoints {
  points: number | null
  possible: number
}

/** Exam score 0-100, or `null` while any question is still ungraded. */
export function totalScore(questions: GradedPoints[]): number | null {
  let earned = 0
  let possible = 0
  for (const q of questions) {
    if (q.points == null) return null
    earned += q.points
    possible += q.possible
  }
  return possible > 0 ? Math.round((earned / possible) * 100) : null
}
