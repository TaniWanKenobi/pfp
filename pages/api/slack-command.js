const axios = require("axios").default;
import { WebClient } from "@slack/web-api";
const sharp = require('sharp');
const crypto = require('crypto');
const path = require('path');
const {
  IMAGE_EXTENSIONS,
  listImages,
  readImage,
  addImage,
  removeImage,
  setState,
  getWeights,
  weightOf,
  pickWeighted,
  getSchedule,
  setSchedule,
} = require('../../lib/image-store');

const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024; // 10MB

// Signature check needs the raw request body, so Next's parser is disabled
export const config = {
  api: { bodyParser: false },
  maxDuration: 10,
};

function getRawBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

// https://api.slack.com/authentication/verifying-requests-from-slack
function verifySlackSignature(req, rawBody) {
  const signingSecret = process.env.SLACK_SIGNING_SECRET;
  const timestamp = req.headers['x-slack-request-timestamp'];
  const signature = req.headers['x-slack-signature'];
  if (!signingSecret || !timestamp || !signature) return false;

  // Reject stale timestamps to prevent replay attacks
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;

  const expected = 'v0=' + crypto
    .createHmac('sha256', signingSecret)
    .update(`v0:${timestamp}:${rawBody}`)
    .digest('hex');
  return timingSafeEqualStr(expected, signature);
}

const ephemeral = (text) => ({ response_type: 'ephemeral', text });

const HELP = [
  '`/tpfp` — change pfp to a random image from the pool',
  '`/tpfp <name>` — change pfp to a specific image (partial names ok)',
  '`/tpfp list` — show all images in the pool',
  '`/tpfp add <image-url>` — download an image into the pool',
  '`/tpfp remove <name>` — delete an image from the pool',
  '`/tpfp link` — open the admin platform (edit, preview, weights)',
  '`/tpfp every <minutes>` — auto-rotate on a timer (e.g. `/tpfp every 10`)',
  '`/tpfp timer` — show the timer · `/tpfp timer off` — stop it',
  '`/tpfp help` — this message',
].join('\n');

// Keep only safe filename characters; no paths, no traversal
function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.{2,}/g, '.').slice(-80);
}

function findByName(photos, query) {
  const q = query.toLowerCase();
  return photos.find((p) => p.name.toLowerCase() === q) ||
         photos.find((p) => p.name.toLowerCase().includes(q));
}

async function setPhotoTo(image) {
  const squareImageBuffer = await sharp(await readImage(image))
    .resize(400, 400)
    .toBuffer();

  const client = new WebClient();
  const slackResponse = await client.users.setPhoto({
    image: squareImageBuffer,
    token: process.env.SLACK_TOKEN,
  });

  await setState({
    imageName: image.name,
    imageUrl: image.url,
    changedVia: 'Slack',
    changedAt: Date.now(),
    slackAvatarHash: (slackResponse.profile && slackResponse.profile.avatar_hash) || null,
  });
}

export default async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const rawBody = await getRawBody(req);

  if (!verifySlackSignature(req, rawBody)) {
    return res.status(401).json({ error: 'invalid signature' });
  }

  const params = new URLSearchParams(rawBody);

  // Slack sends this probe when "Escape channels..." SSL check is on
  if (params.get('ssl_check')) {
    return res.status(200).send('');
  }

  // Owner-only: the signature proves the request came from Slack,
  // this proves it came from *you*
  const ownerId = process.env.OWNER_SLACK_ID;
  if (!ownerId || params.get('user_id') !== ownerId) {
    return res.status(200).json(ephemeral("nice try :) only the owner can change this pfp"));
  }

  const text = (params.get('text') || '').trim();
  const [subcommand, ...rest] = text.split(/\s+/);
  const arg = rest.join(' ');

  const baseUrl = process.env.SITE_URL ||
    `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}`;

  try {
    switch ((subcommand || '').toLowerCase()) {
      case 'help':
        return res.status(200).json(ephemeral(HELP));

      case 'link':
      case 'admin':
        return res.status(200).json(ephemeral(`🎛️ admin platform: ${baseUrl}/admin`));

      case 'every': {
        const minutes = Number(arg);
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10080) {
          return res.status(200).json(ephemeral('usage: `/tpfp every <minutes>` — between 1 and 10080 (one week). example: `/tpfp every 10`'));
        }
        await setSchedule({ everyMinutes: minutes, nextAt: Date.now() + minutes * 60000 });
        return res.status(200).json(ephemeral(
          `⏱ auto-rotation set to every ${minutes} minute(s) — first change in ~${minutes} min. \`/tpfp timer off\` to stop.`
        ));
      }

      case 'timer': {
        if (arg.toLowerCase() === 'off') {
          await setSchedule({ everyMinutes: 0, nextAt: null });
          return res.status(200).json(ephemeral('⏱ auto-rotation turned off'));
        }
        const schedule = await getSchedule();
        const every = Number(schedule.everyMinutes) || 0;
        if (!every) {
          return res.status(200).json(ephemeral('⏱ auto-rotation is off — `/tpfp every <minutes>` to turn it on'));
        }
        const secondsLeft = Math.max(0, Math.ceil(((schedule.nextAt || 0) - Date.now()) / 1000));
        return res.status(200).json(ephemeral(
          `⏱ auto-rotation: every ${every} minute(s) — next change in ${Math.floor(secondsLeft / 60)}m ${secondsLeft % 60}s`
        ));
      }

      case 'list': {
        const photos = await listImages(baseUrl);
        if (photos.length === 0) return res.status(200).json(ephemeral('the image pool is empty — `/tpfp add <url>` to add one'));
        const weights = await getWeights();
        const total = photos.reduce((sum, p) => sum + weightOf(weights, p.name), 0);
        return res.status(200).json(ephemeral(
          `${photos.length} image(s) in the pool:\n${photos.map((p) => {
            const w = weightOf(weights, p.name);
            const share = total > 0 ? Math.round((w / total) * 100) : 0;
            return `• \`${p.name}\` — weight ${w} (${share}%)`;
          }).join('\n')}`
        ));
      }

      case 'add': {
        if (!arg) return res.status(200).json(ephemeral('usage: `/tpfp add <image-url>`'));
        let url;
        try {
          url = new URL(arg.replace(/^<|>$/g, '')); // Slack wraps URLs in <>
        } catch {
          return res.status(200).json(ephemeral(`that doesn't look like a URL: \`${arg}\``));
        }
        if (!['http:', 'https:'].includes(url.protocol)) {
          return res.status(200).json(ephemeral('only http(s) URLs are allowed'));
        }

        const download = await axios.get(url.href, {
          responseType: 'arraybuffer',
          maxContentLength: MAX_DOWNLOAD_BYTES,
          timeout: 8000,
        });
        const buffer = Buffer.from(download.data);

        // sharp decoding the image doubles as validation that it IS an image
        const meta = await sharp(buffer).metadata();
        const ext = meta.format === 'jpeg' ? '.jpg' : `.${meta.format}`;
        if (!IMAGE_EXTENSIONS.includes(ext)) {
          return res.status(200).json(ephemeral(`unsupported image format: ${meta.format}`));
        }

        const existing = await listImages(baseUrl);
        let base = sanitizeFilename(path.basename(url.pathname, path.extname(url.pathname))) || 'image';
        let filename = `${base}${ext}`;
        if (existing.some((p) => p.name === filename)) {
          filename = `${base}-${Date.now()}${ext}`;
        }
        await addImage(filename, buffer);
        console.log(`Image added via /tpfp: ${filename} (${meta.width}x${meta.height})`);
        return res.status(200).json(ephemeral(
          `✅ added \`${filename}\` (${meta.width}×${meta.height}) — pool now has ${existing.length + 1} image(s)`
        ));
      }

      case 'remove': {
        if (!arg) return res.status(200).json(ephemeral('usage: `/tpfp remove <name>`'));
        const photos = await listImages(baseUrl);
        const target = findByName(photos, arg);
        if (!target) {
          return res.status(200).json(ephemeral(`couldn't find \`${arg}\` — try \`/tpfp list\``));
        }
        await removeImage(target);
        console.log(`Image removed via /tpfp: ${target.name}`);
        return res.status(200).json(ephemeral(
          `🗑️ removed \`${target.name}\` — pool now has ${photos.length - 1} image(s)`
        ));
      }

      default: {
        // No subcommand: random. Anything else: treat as an image name.
        const photos = await listImages(baseUrl);
        if (photos.length === 0) {
          return res.status(200).json(ephemeral('the image pool is empty — `/tpfp add <url>` to add one'));
        }

        let picked;
        if (text) {
          picked = findByName(photos, text);
          if (!picked) {
            return res.status(200).json(ephemeral(
              `couldn't find an image matching \`${text}\` — try \`/tpfp list\` or \`/tpfp help\``
            ));
          }
        } else {
          picked = pickWeighted(photos, await getWeights());
        }

        await setPhotoTo(picked);
        console.log(`PFP changed to ${picked.name} via /tpfp slash command`);
        return res.status(200).json(ephemeral(`🎩 pfp is now \`${picked.name}\``));
      }
    }
  } catch (error) {
    console.error('slash command failed:', error);
    return res.status(200).json(ephemeral(`something broke: ${error.message}`));
  }
};
