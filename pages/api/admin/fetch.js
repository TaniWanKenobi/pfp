// Serves an image's raw bytes same-origin so the admin crop editor's canvas
// is never tainted by cross-origin blob URLs.
const path = require('path');
const { requireOwner } = require('../../../lib/owner-auth');
const { listImages, readImage } = require('../../../lib/image-store');

const CONTENT_TYPES = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp',
};

export default async (req, res) => {
  if (!requireOwner(req, res)) return;

  const name = path.basename(String(req.query.name || ''));
  const photos = await listImages('');
  const target = photos.find((p) => p.name === name);
  if (!target) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${name}` });
  }

  const buffer = await readImage(target);
  res.setHeader('Content-Type', CONTENT_TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
};
