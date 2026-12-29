import { describe, expect, it } from "vitest";
import { describeSubmissionForGrading } from "./analytics.js";

describe("describeSubmissionForGrading", () => {
  it("names the student and shows each answer as text, not as an option id", () => {
    const out = describeSubmissionForGrading(
      {
        submission: { id: 7, exam_title: "Final", student_name: "Ana", score: 50, feedback: "", review_status: "ai_reviewed" },
        questions: [
          {
            question_id: 1,
            text: "2+2?",
            type: "multiple_choice",
            options: [{ text: "3", is_correct: false }, { text: "4", is_correct: true }],
            student_answer: "10",
            points_earned: 0,
            points_possible: 5,
            ai_feedback: null,
          },
        ],
      },
      [{ question_id: 1, question_options: [{ option_id: 10, option_text: "3" }, { option_id: 11, option_text: "4" }] }]
    );
    expect(out).toContain("Ana");
    expect(out).toContain("Student answered: 3");
    expect(out).toContain("Correct answer: 4");
    expect(out).toContain("Points: 0/5");
  });
});
