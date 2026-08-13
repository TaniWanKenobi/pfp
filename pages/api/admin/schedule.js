const { requireOwner } = require('../../../lib/owner-auth');
const { setSchedule } = require('../../../lib/image-store');

const MAX_MINUTES = 7 * 24 * 60; // one week

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const everyMinutes = Number((req.body || {}).everyMinutes);
  if (!Number.isFinite(everyMinutes) || everyMinutes < 0 || everyMinutes > MAX_MINUTES) {
    return res.status(400).json({
      error: 'Bad request',
      message: `everyMinutes must be a number between 0 (off) and ${MAX_MINUTES} (one week)`,
    });
  }

  const schedule = everyMinutes > 0
    ? { everyMinutes, nextAt: Date.now() + everyMinutes * 60000 }
    : { everyMinutes: 0, nextAt: null };
  await setSchedule(schedule);

  console.log(`Auto-rotation ${everyMinutes > 0 ? `set to every ${everyMinutes} minute(s)` : 'disabled'} via admin`);
  res.json({ ok: true, ...schedule });
};
