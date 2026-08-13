// Sets a specific image from the pool as the Slack profile picture.
import { WebClient } from "@slack/web-api";
const sharp = require('sharp');
const { requireOwner } = require('../../../lib/owner-auth');
const { listImages, readImage, setState } = require('../../../lib/image-store');

export const config = {
  maxDuration: 10,
};

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const { name } = req.body || {};
  const baseUrl = process.env.SITE_URL ||
    `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  const photos = await listImages(baseUrl);
  const target = photos.find((p) => p.name === name);
  if (!target) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${name} — the list may be stale, refresh the page` });
  }

  try {
    const squareImageBuffer = await sharp(await readImage(target))
      .resize(400, 400)
      .toBuffer();

    const client = new WebClient();
    const slackResponse = await client.users.setPhoto({
      image: squareImageBuffer,
      token: process.env.SLACK_TOKEN,
    });

    await setState({
      imageName: target.name,
      imageUrl: target.url,
      changedVia: 'admin',
      changedAt: Date.now(),
      slackAvatarHash: (slackResponse.profile && slackResponse.profile.avatar_hash) || null,
    });

    console.log(`PFP set to ${target.name} via admin`);
    res.json({ ok: true, name: target.name });
  } catch (error) {
    console.error('use failed:', error);
    res.status(502).json({
      error: 'Slack error',
      message: `Slack rejected the change (${error.message}) — wait a few seconds and try again`,
    });
  }
};
