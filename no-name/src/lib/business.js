// Business details shown on the legal and contact pages (Razorpay checks these before activating payments).
// TODO(owner): replace every [bracketed placeholder] below with your real, registered details before going live.
// The support email comes from VITE_SUPPORT_EMAIL (set it in Vercel's environment variables).
// Payments are hidden unless VITE_PAYMENTS_ENABLED=true at build time: no Pricing or Billing pages, links or prices,
// and anyone out of free interviews is pointed to their own Gemini key. (The API also refuses orders until the
// Razorpay variables are set.)
export const PAYMENTS_ENABLED = import.meta.env.VITE_PAYMENTS_ENABLED === 'true';

export const BUSINESS = {
  name: '[Your registered business name]',
  address: '[Your registered business address, city, state, PIN code]',
  phone: '[Your support phone number]',
  jurisdiction: '[Your city], India',
  grievanceOfficer: '[Name of your grievance officer]',
  supportEmail: import.meta.env.VITE_SUPPORT_EMAIL || '[support@your-domain.com]',
  lastUpdated: '29 December 2026',
};
