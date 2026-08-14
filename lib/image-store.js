// Image + state storage that works in both homes:
//  - local/self-hosted: files in public/images, state in .pfp-state.json
//  - Vercel: Vercel Blob (images/* and state/current.json), since the
//    serverless filesystem is read-only
// Backend is picked by the presence of BLOB_READ_WRITE_TOKEN.
//
// Talks to the Blob REST API directly (protocol v11, same wire format as
// @vercel/blob) — the official SDK uses syntax Next 9's webpack 4 can't parse.
const fs = require('fs');
const path = require('path');
const axios = require('axios').default;

const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
const IMAGES_DIR = path.join(process.cwd(), 'public', 'images');
const STATE_FILE = path.join(process.cwd(), '.pfp-state.json');
const BLOB_API = 'https://vercel.com/api/blob';

const useBlob = () => !!process.env.BLOB_READ_WRITE_TOKEN;

function blobHeaders(extra = {}) {
  return {
    authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}`,
    'x-api-version': '11',
    ...extra,
  };
}

async function blobList(prefix) {
  const response = await axios.get(`${BLOB_API}?prefix=${encodeURIComponent(prefix)}&limit=1000`, {
    headers: blobHeaders(),
  });
  return response.data.blobs || [];
}

async function blobPut(pathname, body, contentType, allowOverwrite, cacheMaxAge) {
  const response = await axios.put(`${BLOB_API}/?pathname=${encodeURIComponent(pathname)}`, body, {
    headers: blobHeaders({
      'x-content-type': contentType,
      'x-add-random-suffix': '0',
      'x-allow-overwrite': allowOverwrite ? '1' : '0',
      ...(cacheMaxAge !== undefined ? { 'x-cache-control-max-age': String(cacheMaxAge) } : {}),
    }),
    maxBodyLength: 50 * 1024 * 1024,
  });
  return response.data;
}

async function blobDel(urls) {
  await axios.post(`${BLOB_API}/delete`, { urls: Array.isArray(urls) ? urls : [urls] }, {
    headers: blobHeaders({ 'content-type': 'application/json' }),
  });
}

function isImageName(name) {
  return IMAGE_EXTENSIONS.includes(path.extname(name).toLowerCase());
}

const CONTENT_TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp',
};

// Returns [{ name, url }] — url is what a browser (and image fetch) can load.
async function listImages(baseUrl) {
  if (useBlob()) {
    const blobs = await blobList('images/');
    return blobs
      .filter((b) => isImageName(b.pathname))
      .map((b) => ({ name: b.pathname.replace(/^images\//, ''), url: b.url }));
  }
  return fs.readdirSync(IMAGES_DIR)
    .filter(isImageName)
    .map((name) => ({ name, url: `${baseUrl}/images/${name}` }));
}

async function readImage(image) {
  if (useBlob()) {
    const response = await axios.get(image.url, { responseType: 'arraybuffer' });
    return Buffer.from(response.data);
  }
  return fs.readFileSync(path.join(IMAGES_DIR, image.name));
}

async function addImage(name, buffer) {
  if (useBlob()) {
    const contentType = CONTENT_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const blob = await blobPut(`images/${name}`, buffer, contentType, false);
    return { name, url: blob.url };
  }
  fs.writeFileSync(path.join(IMAGES_DIR, name), buffer);
  return { name, url: `/images/${name}` };
}

async function removeImage(image) {
  if (useBlob()) {
    await blobDel(image.url);
    return;
  }
  fs.unlinkSync(path.join(IMAGES_DIR, image.name));
}

// State files are NEVER overwritten in place: Vercel's CDN can serve a
// replaced blob's old content long past its cache lifetime, and query-string
// cache-busting is not reliable against it. Instead every write creates a
// fresh `<prefix>-<timestamp>.json` (a URL the CDN has never seen) and old
// versions are deleted afterwards. Reads list the prefix (an API call, never
// CDN-cached) and fetch the newest.
function newestBlob(blobs) {
  return blobs.slice().sort((a, b) => {
    const t = new Date(b.uploadedAt) - new Date(a.uploadedAt);
    return t !== 0 ? t : b.pathname.localeCompare(a.pathname);
  })[0];
}

async function readJsonStore(prefix, filePath) {
  try {
    if (useBlob()) {
      const blobs = await blobList(prefix);
      if (blobs.length === 0) return {};
      const latest = newestBlob(blobs);
      const separator = latest.url.includes('?') ? '&' : '?';
      const response = await axios.get(`${latest.url}${separator}_=${Date.now()}`, {
        headers: { 'cache-control': 'no-cache' },
      });
      return typeof response.data === 'object' ? response.data : JSON.parse(response.data);
    }
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

async function writeJsonStore(prefix, filePath, value) {
  if (useBlob()) {
    const newPath = `${prefix}-${Date.now()}.json`;
    await blobPut(newPath, JSON.stringify(value), 'application/json', false, 0);
    try {
      const stale = (await blobList(prefix)).filter((b) => b.pathname !== newPath);
      if (stale.length > 0) await blobDel(stale.map((b) => b.url));
    } catch {
      // cleanup is best-effort; the newest file still wins on read
    }
    return;
  }
  fs.writeFileSync(filePath, JSON.stringify(value));
}

// Small JSON state: { imageName, imageUrl, changedVia, changedAt, slackAvatarHash }
const STATE_PREFIX = 'state/current';
const getState = () => readJsonStore(STATE_PREFIX, STATE_FILE);
const setState = (state) => writeJsonStore(STATE_PREFIX, STATE_FILE, state);

// Weights: { [imageName]: number } — relative pick frequency, default 1
const WEIGHTS_PREFIX = 'state/weights';
const WEIGHTS_FILE = path.join(process.cwd(), '.pfp-weights.json');
const getWeights = () => readJsonStore(WEIGHTS_PREFIX, WEIGHTS_FILE);
const setWeights = (weights) => writeJsonStore(WEIGHTS_PREFIX, WEIGHTS_FILE, weights);

// Auto-rotation schedule: { everyMinutes: number (0 = off), nextAt: ms timestamp | null }
const SCHEDULE_PREFIX = 'state/schedule';
const SCHEDULE_FILE = path.join(process.cwd(), '.pfp-schedule.json');
const getSchedule = () => readJsonStore(SCHEDULE_PREFIX, SCHEDULE_FILE);
const setSchedule = (schedule) => writeJsonStore(SCHEDULE_PREFIX, SCHEDULE_FILE, schedule);

// Originals archive: the full-resolution source of an edited image, so crops
// are never destructive. Mapping { poolImageName: { path, url } } lives in
// its own JSON store; the bytes live under originals/ (blob) or
// .pfp-originals/ (local).
const ORIGINALS_DIR = path.join(process.cwd(), '.pfp-originals');
const ORIGINS_PREFIX = 'state/origins';
const ORIGINS_FILE = path.join(process.cwd(), '.pfp-origins.json');
const getOrigins = () => readJsonStore(ORIGINS_PREFIX, ORIGINS_FILE);
const setOrigins = (origins) => writeJsonStore(ORIGINS_PREFIX, ORIGINS_FILE, origins);

async function saveOriginal(name, buffer) {
  const stampedName = `${Date.now()}-${name}`;
  if (useBlob()) {
    const contentType = CONTENT_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const blob = await blobPut(`originals/${stampedName}`, buffer, contentType, false);
    return { path: `originals/${stampedName}`, url: blob.url };
  }
  if (!fs.existsSync(ORIGINALS_DIR)) fs.mkdirSync(ORIGINALS_DIR, { recursive: true });
  const filePath = path.join(ORIGINALS_DIR, stampedName);
  fs.writeFileSync(filePath, buffer);
  return { path: filePath, url: null };
}

async function readOriginal(ref) {
  if (useBlob()) {
    const response = await axios.get(ref.url, { responseType: 'arraybuffer' });
    return Buffer.from(response.data);
  }
  return fs.readFileSync(ref.path);
}

async function removeOriginal(ref) {
  try {
    if (useBlob()) {
      await blobDel(ref.url);
      return;
    }
    fs.unlinkSync(ref.path);
  } catch {
    // best-effort cleanup
  }
}

function weightOf(weights, name) {
  const value = Number(weights[name]);
  return Number.isFinite(value) && value >= 0 ? value : 1;
}

// Weighted random: an image with weight 3 is picked 1.5x as often as weight 2.
// Weight 0 removes an image from rotation (but keeps it in the pool).
function pickWeighted(images, weights) {
  const w = images.map((img) => weightOf(weights, img.name));
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    return images[Math.floor(Math.random() * images.length)];
  }
  let r = Math.random() * total;
  for (let i = 0; i < images.length; i++) {
    r -= w[i];
    if (r < 0) return images[i];
  }
  return images[images.length - 1];
}

module.exports = {
  IMAGE_EXTENSIONS,
  listImages,
  readImage,
  addImage,
  removeImage,
  getState,
  setState,
  getWeights,
  setWeights,
  getSchedule,
  setSchedule,
  getOrigins,
  setOrigins,
  saveOriginal,
  readOriginal,
  removeOriginal,
  weightOf,
  pickWeighted,
};
