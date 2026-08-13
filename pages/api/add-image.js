const sharp = require('sharp');
const crypto = require('crypto');
const path = require('path');
const { IMAGE_EXTENSIONS, listImages, addImage } = require('../../lib/image-store');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB

// Raw image bytes come in the body, so Next's parser is disabled
export const config = {
  api: { bodyParser: false },
  maxDuration: 10,
};

function secretsMatch(provided, secret) {
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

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

// Keep only safe filename characters; no paths, no traversal
function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.{2,}/g, '.').slice(-80);
}

export default async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Owner-only, same key as /api/set-profile. Fails closed if unset.
  const provided = req.query.bypass || req.headers['x-auth-key'];
  const secret = process.env.BYPASS_PASSWORD;
  if (!secret || !provided || !secretsMatch(provided, secret)) {
    return res.status(403).json({
      error: 'Forbidden',
      message: 'only the owner can add images :)'
    });
  }

  let buffer;
  try {
    buffer = await getRawBody(req, MAX_UPLOAD_BYTES);
  } catch (error) {
    if (error.message === 'too_large') {
      return res.status(413).json({ error: 'Too large', message: 'that image is over the 10MB limit — compress or resize it and try again' });
    }
    throw error;
  }
  if (!buffer || buffer.length === 0) {
    return res.status(400).json({ error: 'Empty body', message: 'the upload arrived empty — try again (or try a different browser)' });
  }

  try {
    // sharp decoding the image doubles as validation that it IS an image
    const meta = await sharp(buffer).metadata();
    const ext = meta.format === 'jpeg' ? '.jpg' : `.${meta.format}`;
    if (!IMAGE_EXTENSIONS.includes(ext)) {
      return res.status(415).json({ error: 'Unsupported format', message: `this is a ${meta.format} file — only PNG, JPG, GIF, and WebP work here. re-save it in one of those formats.` });
    }

    const baseUrl = process.env.SITE_URL ||
      `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
    const existing = await listImages(baseUrl);

    const requested = path.basename(String(req.query.filename || 'image'));
    let base = sanitizeFilename(requested.replace(/\.[^.]*$/, '')) || 'image';
    let filename = `${base}${ext}`;
    if (existing.some((p) => p.name === filename)) {
      filename = `${base}-${Date.now()}${ext}`;
    }

    await addImage(filename, buffer);
    console.log(`Image added via web: ${filename} (${meta.width}x${meta.height})`);
    return res.status(200).json({
      ok: true,
      name: filename,
      width: meta.width,
      height: meta.height,
      count: existing.length + 1,
    });
  } catch (error) {
    console.error('add-image failed:', error);
    return res.status(400).json({ error: 'Invalid image', message: 'that file could not be decoded as an image — it may be corrupted, or not actually an image (e.g. a renamed PDF). open it in an image viewer, re-save as PNG or JPG, and try again.' });
  }
};
