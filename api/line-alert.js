// Vercel Serverless Function: /api/line-alert
// GET  -> called by Vercel Cron (see vercel.json); requires CRON_SECRET
// POST -> from the web app: { adminUsername, adminPassword, dryRun, testBroadcast }
//         testBroadcast (admin) sends a fixed test text to every friend of the OA
//         dryRun returns the message text without sending (staff or admin);
//         actually sending requires admin

import { supabaseConfigured } from './_supabase.js';
import { requireAdmin, requireStaffOrAdmin } from './_auth.js';
import { buildAlert, sendAlert, sendTestBroadcast } from './_line.js';

export default async function handler(req, res) {
  if (!supabaseConfigured()) {
    res.status(200).json({ ok: false, error: 'ยังไม่ได้ตั้งค่า Supabase ใน Vercel Environment Variables' });
    return;
  }

  try {
    if (req.method === 'GET') {
      const secret = process.env.CRON_SECRET;
      if (!secret || req.headers.authorization !== 'Bearer ' + secret) {
        res.status(401).json({ ok: false, error: 'unauthorized' });
        return;
      }
      const { expired, soon } = await sendAlert();
      res.status(200).json({ ok: true, expired, soon });
      return;
    }

    if (req.method === 'POST') {
      if ((req.body || {}).testBroadcast) {
        if (!(await requireAdmin(req, res))) return;
        await sendTestBroadcast();
        res.status(200).json({ ok: true });
        return;
      }
      const dryRun = Boolean((req.body || {}).dryRun);
      const guard = dryRun ? requireStaffOrAdmin : requireAdmin;
      if (!(await guard(req, res))) return;
      const report = dryRun ? await buildAlert() : await sendAlert();
      res.status(200).json({ ok: true, ...report });
      return;
    }

    res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    // A failed cron run must show as failed in the Vercel logs, not as 200.
    res.status(req.method === 'GET' ? 500 : 200).json({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}
