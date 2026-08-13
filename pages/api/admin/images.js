import { WebClient } from "@slack/web-api";
const { requireOwner } = require('../../../lib/owner-auth');
const { listImages, getWeights, weightOf, getState, getSchedule } = require('../../../lib/image-store');

export default async (req, res) => {
  if (!requireOwner(req, res)) return;

  const baseUrl = process.env.SITE_URL ||
    `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;

  res.setHeader('Cache-Control', 'no-store');
  const [photos, weights, state, schedule] = await Promise.all([listImages(baseUrl), getWeights(), getState(), getSchedule()]);
  const total = photos.reduce((sum, p) => sum + weightOf(weights, p.name), 0);

  // Ask Slack what the avatar ACTUALLY is right now, so the "current pfp"
  // badge reflects reality even when the avatar was changed outside this app.
  // Requires the users.profile:read scope; degrades gracefully without it.
  let slackProfile = null;
  try {
    const client = new WebClient();
    const response = await client.users.profile.get({ token: process.env.SLACK_TOKEN });
    slackProfile = response.profile || null;
  } catch {
    // missing scope or transient Slack error — fall back to our own records
  }

  let current = state.imageName || null;
  let externalChange = false;
  if (slackProfile && slackProfile.avatar_hash && state.slackAvatarHash &&
      slackProfile.avatar_hash !== state.slackAvatarHash) {
    // Slack's avatar is not the one this app last set
    current = null;
    externalChange = true;
  }

  res.json({
    images: photos.map((p) => ({
      name: p.name,
      url: p.url,
      weight: weightOf(weights, p.name),
      share: total > 0 ? weightOf(weights, p.name) / total : 0,
    })),
    totalWeight: total,
    current,
    externalChange,
    slackAvatar: slackProfile ? (slackProfile.image_192 || slackProfile.image_512 || null) : null,
    slackVerified: !!(slackProfile && slackProfile.avatar_hash),
    schedule: {
      everyMinutes: Number(schedule.everyMinutes) || 0,
      nextAt: schedule.nextAt || null,
    },
  });
};
