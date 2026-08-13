// Redirects to a random image from the pool
const { listImages } = require('../../lib/image-store');

export default async (req, res) => {
  const baseUrl = process.env.SITE_URL ||
    `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  const photos = await listImages(baseUrl);
  if (photos.length === 0) {
    res.statusCode = 503
    return res.json({ error: 'No images', message: 'the image pool is empty' })
  }
  res.statusCode = 200
  res.redirect(photos[Math.floor(Math.random() * photos.length)].url)
}
