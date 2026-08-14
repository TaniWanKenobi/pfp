// Replaces an image's content (used by the crop editor). Uploads the edited
// bytes under a fresh filename and deletes the old blob — a new URL sidesteps
// CDN caching of the old content — while carrying the weight over.
const sharp = require('sharp');
const path = require('path');
const { requireOwner } = require('../../../lib/owner-auth');
const {
  IMAGE_EXTENSIONS,
  listImages,
  readImage,
  addImage,
  removeImage,
  getWeights,
  setWeights,
  getState,
  setState,
  getOrigins,
  setOrigins,
  saveOriginal,
} = require('../../../lib/image-store');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const config = {
  api: { bodyParser: false },
  maxDuration: 10,
};

function getRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const oldName = path.basename(String(req.query.filename || ''));
  const photos = await listImages('');
  const target = photos.find((p) => p.name === oldName);
  if (!target) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${oldName}` });
  }

  let buffer;
  try {
    buffer = await getRawBody(req, MAX_UPLOAD_BYTES);
  } catch (error) {
    if (error.message === 'too_large') {
      return res.status(413).json({ error: 'Too large', message: 'the edited image is over the 10MB limit — zoom out a little or use a smaller source image' });
    }
    throw error;
  }

  try {
    const meta = await sharp(buffer).metadata();
    const ext = meta.format === 'jpeg' ? '.jpg' : `.${meta.format}`;
    if (!IMAGE_EXTENSIONS.includes(ext)) {
      return res.status(415).json({ error: 'Unsupported format', message: `this is a ${meta.format} file — only PNG, JPG, GIF, and WebP work here` });
    }

    // Preserve the full-resolution source: the first time an image is edited,
    // archive its current bytes as the original. Later edits keep pointing at
    // that same original, so crops are never destructive.
    const origins = await getOrigins();
    let originalRef = origins[oldName];
    if (!originalRef) {
      originalRef = await saveOriginal(oldName, await readImage(target));
    }

    // strip the old extension and any previous -<timestamp> edit suffix
    const base = oldName.replace(/\.[^.]*$/, '').replace(/-\d{13}$/, '');
    const newName = `${base}-${Date.now()}${ext}`;

    const added = await addImage(newName, buffer);

    delete origins[oldName];
    origins[newName] = originalRef;
    await setOrigins(origins);

    const weights = await getWeights();
    if (oldName in weights) {
      weights[newName] = weights[oldName];
      delete weights[oldName];
      await setWeights(weights);
    }

    await removeImage(target);

    // keep the homepage's "current pfp" pointer fresh if it referenced this image
    const state = await getState();
    if (state.imageName === oldName) {
      await setState({ ...state, imageName: newName, imageUrl: added.url });
    }

    console.log(`Image replaced via admin: ${oldName} -> ${newName}`);
    res.json({ ok: true, name: newName, url: added.url });
  } catch (error) {
    console.error('replace failed:', error);
    res.status(400).json({ error: 'Invalid image', message: 'the edited image could not be decoded — try the edit again, and if it keeps failing, re-upload the original' });
  }
};
