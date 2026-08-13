const sharp = require('sharp');
const { getState } = require('../../lib/image-store');

export default async (req, res) => {
  try {
    const state = await getState();
    if (!state.imageUrl) {
      return res.status(404).json({ error: 'No current profile picture found' });
    }

    const response = await fetch(state.imageUrl);
    if (!response.ok) {
      return res.status(404).json({ error: 'Current image not reachable' });
    }

    const resizedImage = await sharp(Buffer.from(await response.arrayBuffer()))
      .resize(100, 100, {
        fit: 'cover',
        position: 'center'
      })
      .toBuffer();

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(resizedImage);
  } catch (error) {
    console.error('Error resizing image:', error);
    res.status(500).json({ error: 'Failed to process image' });
  }
};
