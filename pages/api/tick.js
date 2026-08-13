// The heartbeat of auto-rotation. Anyone (or anything — an uptime pinger, the
// admin page's countdown) may call this; it only rotates when the owner's
// schedule says a rotation is due, so it grants no control to strangers.
const { getSchedule, setSchedule } = require('../../lib/image-store');
const { rotatePfp } = require('../../lib/rotate-pfp');

export const config = {
  maxDuration: 10,
};

export default async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const schedule = await getSchedule();
  const everyMinutes = Number(schedule.everyMinutes) || 0;
  const now = Date.now();

  if (everyMinutes <= 0) {
    return res.json({ enabled: false, rotated: false });
  }

  if (schedule.nextAt && now < schedule.nextAt) {
    return res.json({
      enabled: true,
      rotated: false,
      everyMinutes,
      nextAt: schedule.nextAt,
      secondsLeft: Math.ceil((schedule.nextAt - now) / 1000),
    });
  }

  // Due. Claim the next slot BEFORE rotating so overlapping ticks don't double-fire.
  const nextAt = now + everyMinutes * 60000;
  await setSchedule({ everyMinutes, nextAt });

  try {
    const baseUrl = process.env.SITE_URL ||
      `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
    const name = await rotatePfp(baseUrl, 'timer');
    return res.json({ enabled: true, rotated: true, name, everyMinutes, nextAt });
  } catch (error) {
    console.error('scheduled rotation failed:', error);
    return res.status(502).json({
      enabled: true,
      rotated: false,
      everyMinutes,
      nextAt,
      message: `rotation failed (${error.message}) — will retry at the next scheduled time`,
    });
  }
};
