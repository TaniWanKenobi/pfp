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
const STATE_BLOB_PATH = 'state/current.json';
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

async function blobPut(pathname, body, contentType, allowOverwrite) {
  const response = await axios.put(`${BLOB_API}/?pathname=${encodeURIComponent(pathname)}`, body, {
    headers: blobHeaders({
      'x-content-type': contentType,
      'x-add-random-suffix': '0',
      'x-allow-overwrite': allowOverwrite ? '1' : '0',
    }),
    maxBodyLength: 50 * 1024 * 1024,
  });
  return response.data;
}

async function blobDel(url) {
  await axios.post(`${BLOB_API}/delete`, { urls: [url] }, {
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

// Small JSON state: { imageName, imageUrl, changedVia, changedAt }
async function getState() {
  try {
    if (useBlob()) {
      const blobs = await blobList(STATE_BLOB_PATH);
      if (blobs.length === 0) return {};
      const response = await axios.get(blobs[0].url, {
        headers: { 'cache-control': 'no-cache' },
      });
      return typeof response.data === 'object' ? response.data : JSON.parse(response.data);
    }
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function setState(state) {
  if (useBlob()) {
    await blobPut(STATE_BLOB_PATH, JSON.stringify(state), 'application/json', true);
    return;
  }
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
}

module.exports = {
  IMAGE_EXTENSIONS,
  listImages,
  readImage,
  addImage,
  removeImage,
  getState,
  setState,
};
