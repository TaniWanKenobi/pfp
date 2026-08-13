import { WebClient } from "@slack/web-api";
const sharp = require('sharp');
const crypto = require('crypto');
const { listImages, readImage, setState, getWeights, pickWeighted } = require('../../lib/image-store');

// Constant-time comparison so the secret can't be guessed via timing
function secretsMatch(provided, secret) {
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const config = {
  maxDuration: 10,
};

export default async (req, res) => {
  // Owner-only: every request (browser, cron, curl) must present the secret,
  // either as ?bypass=... or an x-auth-key header. Fails closed if the
  // BYPASS_PASSWORD env var is not configured.
  const provided = req.query.bypass || req.headers['x-auth-key'];
  const secret = process.env.BYPASS_PASSWORD;
  if (!secret || !provided || !secretsMatch(provided, secret)) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'only the owner can change this pfp :)'
    });
  }

  // Base URL of this deployment (env override, else derived from the request)
  const baseUrl = process.env.SITE_URL ||
    `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;

  const photos = await listImages(baseUrl);
  if (photos.length === 0) {
    return res.status(503).json({
      error: 'No images',
      message: 'the image pool is empty — add some photos first'
    });
  }
  const picked = pickWeighted(photos, await getWeights());
  const squareImageBuffer = await sharp(await readImage(picked))
    .resize(400, 400)
    .toBuffer();

  const client = new WebClient();
  const slackResponse = await client.users.setPhoto({
    image: squareImageBuffer,
    token: process.env.SLACK_TOKEN,
  });

  console.log(`PFP changed to ${picked.name} via web`);

  await setState({
    imageName: picked.name,
    imageUrl: picked.url,
    changedVia: 'web',
    changedAt: Date.now(),
    slackAvatarHash: (slackResponse.profile && slackResponse.profile.avatar_hash) || null,
  });
  res.redirect('/');
};
