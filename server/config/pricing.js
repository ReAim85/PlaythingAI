// The credit packs sold through Razorpay (docs/product/API.md, "Billing"). Prices are in paise (100 paise = Rs 1).
// Before launch, check the current Gemini Live price per interview against these (docs/product/PLAN.md, "Unit economics").
export const CURRENCY = "INR";

export const PACKS = [
  { id: "single", name: "1 interview", credits: 1, amountPaise: 1000, popular: false },
  { id: "pack5", name: "5 interviews", credits: 5, amountPaise: 4500, popular: true },
  { id: "pack15", name: "15 interviews", credits: 15, amountPaise: 12000, popular: false },
].map(({ id, name, credits, amountPaise, popular }) =>
  Object.freeze({ id, name, credits, amountPaise, perInterviewPaise: Math.round(amountPaise / credits), popular }),
);

export function getPack(id) {
  return PACKS.find((p) => p.id === id) || null;
}
