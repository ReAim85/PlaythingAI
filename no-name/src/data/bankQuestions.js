export const bankQuestions = [
  {
    id: "simple-interest",
    title: "Simple & Compound Interest",
    difficulty: "Easy",
    question:
      "A customer deposits Rs 50,000 in a fixed deposit at 8% per annum compound interest, compounded quarterly. What will be the maturity amount after 2 years? Also, how much more does the customer earn compared to simple interest at the same rate?",
    hints: [
      "CI quarterly: A = P(1 + r/4)^(4n)",
      "SI: A = P(1 + rn)",
    ],
  },
  {
    id: "profit-loss-discount",
    title: "Profit, Loss & Discount",
    difficulty: "Medium",
    question:
      "A bank purchases government bonds at a 5% discount on face value of Rs 10,00,000. After 6 months, the bank sells them at a 3% premium on face value. Meanwhile, the bonds paid a half-yearly coupon of 4% on face value. What is the bank's total profit percentage on the investment?",
    hints: [
      "Cost price = face value minus discount",
      "Total return = selling premium + coupon received",
    ],
  },
  {
    id: "ratio-time-work",
    title: "Time, Work & Data Interpretation",
    difficulty: "Hard",
    question:
      "A bank branch has 3 loan officers. Officer A can process 20 loan applications per day, Officer B can process 15, and Officer C can process 25. If the branch receives 480 applications on Monday and all three officers start working together, but Officer A leaves after working for 60% of the total time, how many hours will it take to clear all applications assuming an 8-hour workday? Round to the nearest hour.",
    hints: [
      "Combined rate with all three working together",
      "Split into two phases: all three, then B and C only",
    ],
  },
];

export const bankTransitionNote =
  "[DIRECTOR NOTE - DO NOT READ ALOUD] Wrap up the current topic in one short sentence, then tell the candidate you'd like to go through a few quantitative problems that are common in banking roles. Present the first problem below. [END NOTE]";

export function formatBankQuestionDirective(question, index, total) {
  return (
    `[DIRECTOR NOTE - DO NOT READ ALOUD] Quantitative problem ${index + 1} of ${total} (${question.difficulty}). ` +
    "Present this problem to the candidate in your own warm words. Read the numbers clearly:\n" +
    `Topic: ${question.title}\n` +
    `Problem: ${question.question}\n` +
    "Ask them to think out loud and walk through their approach step by step. Guide them if stuck but don't give the answer. [END NOTE]"
  );
}
