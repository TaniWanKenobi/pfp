const { getState } = require('../../lib/image-store');

export default async (req, res) => {
  const state = await getState();
  res.json({ location: state.changedVia || null });
};
