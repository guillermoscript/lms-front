import { describe, expect, it } from 'vitest'
import { outcomeFromPoints, totalScore } from '@/lib/exams/teacher-review'

describe('outcomeFromPoints', () => {
  it('keeps ungraded apart from zero', () => {
    expect(outcomeFromPoints(null, 10)).toBe('pending')
    expect(outcomeFromPoints(0, 10)).toBe('incorrect')
  })

  it('reports partial and full credit', () => {
    expect(outcomeFromPoints(4, 10)).toBe('partial')
    expect(outcomeFromPoints(10, 10)).toBe('correct')
  })
})

describe('totalScore', () => {
  it('is null while any question is ungraded', () => {
    expect(totalScore([{ points: 10, possible: 10 }, { points: null, possible: 10 }])).toBeNull()
    expect(totalScore([])).toBeNull()
  })

  it('weights by points and rounds', () => {
    expect(totalScore([{ points: 2, possible: 3 }, { points: 0, possible: 3 }])).toBe(33)
  })
})
