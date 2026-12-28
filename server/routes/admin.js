// Numbers for the owner: users, interviews, revenue. Only for accounts with users.is_admin = true (set it with SQL:
// UPDATE users SET is_admin = true WHERE lower(email) = lower('you@example.com');).
import { Router } from "express";
import { query } from "../db/index.js";
import { forbidden } from "../lib/errors.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth, (req, _res, next) => next(req.user.is_admin ? undefined : forbidden()));

router.get("/stats", async (_req, res) => {
  const { rows } = await query(`
    SELECT
      (SELECT count(*) FROM users)::int                                                         AS users_total,
      (SELECT count(*) FROM users WHERE email_verified_at IS NOT NULL)::int                     AS users_verified,
      (SELECT count(*) FROM users WHERE created_at > now() - interval '24 hours')::int          AS signups_24h,
      (SELECT count(DISTINCT user_id) FROM sessions WHERE last_seen_at > now() - interval '24 hours')::int AS active_24h,
      (SELECT count(*) FROM interviews WHERE started_at > now() - interval '24 hours')::int     AS interviews_24h,
      (SELECT count(*) FROM interviews WHERE started_at > now() - interval '24 hours' AND mode = 'credit')::int AS credit_interviews_24h,
      (SELECT count(*) FROM interviews WHERE started_at > now() - interval '24 hours' AND mode = 'byok')::int   AS byok_interviews_24h,
      (SELECT count(*) FROM interviews WHERE started_at > now() - interval '24 hours' AND status = 'failed')::int AS failed_interviews_24h,
      (SELECT count(*) FROM resume_analyses WHERE created_at > now() - interval '24 hours')::int AS analyses_24h,
      (SELECT COALESCE(sum(amount_paise), 0) FROM payments WHERE status = 'paid' AND paid_at > now() - interval '24 hours')::bigint AS revenue_paise_24h,
      (SELECT COALESCE(sum(amount_paise), 0) FROM payments WHERE status = 'paid' AND paid_at > now() - interval '30 days')::bigint  AS revenue_paise_30d,
      (SELECT COALESCE(sum(credits), 0) FROM users)::bigint                                     AS credits_outstanding
  `);
  const s = rows[0];
  res.json({
    success: true,
    stats: {
      usersTotal: s.users_total,
      usersVerified: s.users_verified,
      signups24h: s.signups_24h,
      active24h: s.active_24h,
      interviews24h: s.interviews_24h,
      creditInterviews24h: s.credit_interviews_24h,
      byokInterviews24h: s.byok_interviews_24h,
      failedInterviews24h: s.failed_interviews_24h,
      analyses24h: s.analyses_24h,
      revenuePaise24h: Number(s.revenue_paise_24h),
      revenuePaise30d: Number(s.revenue_paise_30d),
      creditsOutstanding: Number(s.credits_outstanding),
    },
  });
});

export default router;
