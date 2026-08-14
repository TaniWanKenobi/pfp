const { requireOwner } = require('../../../lib/owner-auth');
const {
  listImages,
  removeImage,
  getWeights,
  setWeights,
  getOrigins,
  setOrigins,
  removeOriginal,
} = require('../../../lib/image-store');

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const { name } = req.body || {};
  const photos = await listImages('');
  const target = photos.find((p) => p.name === name);
  if (!target) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${name}` });
  }

  await removeImage(target);
  const weights = await getWeights();
  if (name in weights) {
    delete weights[name];
    await setWeights(weights);
  }
  const origins = await getOrigins();
  if (name in origins) {
    await removeOriginal(origins[name]);
    delete origins[name];
    await setOrigins(origins);
  }
  console.log(`Image deleted via admin: ${name}`);
  res.json({ ok: true, name, count: photos.length - 1 });
};
