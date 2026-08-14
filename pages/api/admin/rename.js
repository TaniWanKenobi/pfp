const path = require('path');
const { requireOwner } = require('../../../lib/owner-auth');
const {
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
} = require('../../../lib/image-store');

function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/\.{2,}/g, '.').slice(-80);
}

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const { from, to } = req.body || {};
  const photos = await listImages('');
  const target = photos.find((p) => p.name === from);
  if (!target) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${from}` });
  }

  const ext = path.extname(from);
  const base = sanitizeFilename(path.basename(String(to || ''), path.extname(String(to || ''))));
  if (!base) {
    return res.status(400).json({ error: 'Bad request', message: 'need a new name' });
  }
  const newName = `${base}${ext}`;
  if (newName === from) return res.json({ ok: true, name: from });
  if (photos.some((p) => p.name === newName)) {
    return res.status(409).json({ error: 'Conflict', message: `${newName} already exists` });
  }

  const buffer = await readImage(target);
  const added = await addImage(newName, buffer);

  const weights = await getWeights();
  if (from in weights) {
    weights[newName] = weights[from];
    delete weights[from];
    await setWeights(weights);
  }

  const origins = await getOrigins();
  if (from in origins) {
    origins[newName] = origins[from];
    delete origins[from];
    await setOrigins(origins);
  }

  await removeImage(target);

  // keep the homepage's "current pfp" pointer fresh if it referenced this image
  const state = await getState();
  if (state.imageName === from) {
    await setState({ ...state, imageName: newName, imageUrl: added.url });
  }

  console.log(`Image renamed via admin: ${from} -> ${newName}`);
  res.json({ ok: true, name: newName, url: added.url });
};
