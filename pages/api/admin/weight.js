const { requireOwner } = require('../../../lib/owner-auth');
const { listImages, getWeights, setWeights } = require('../../../lib/image-store');

export default async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!requireOwner(req, res)) return;

  const { name, weight } = req.body || {};
  const value = Number(weight);
  if (!name || !Number.isFinite(value) || value < 0 || value > 1000) {
    return res.status(400).json({ error: 'Bad request', message: 'need a name and a weight between 0 and 1000' });
  }

  const photos = await listImages('');
  if (!photos.some((p) => p.name === name)) {
    return res.status(404).json({ error: 'Not found', message: `no image named ${name}` });
  }

  const weights = await getWeights();
  weights[name] = value;
  await setWeights(weights);
  res.json({ ok: true, name, weight: value });
};
