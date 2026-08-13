// One weighted rotation: pick an image, set it as the Slack avatar, record it.
const { WebClient } = require('@slack/web-api');
const sharp = require('sharp');
const {
  listImages,
  readImage,
  setState,
  getWeights,
  pickWeighted,
} = require('./image-store');

async function rotatePfp(baseUrl, changedVia) {
  const [photos, weights] = await Promise.all([listImages(baseUrl), getWeights()]);
  if (photos.length === 0) {
    throw new Error('the image pool is empty');
  }
  const picked = pickWeighted(photos, weights);

  const squareImageBuffer = await sharp(await readImage(picked))
    .resize(400, 400)
    .toBuffer();

  const client = new WebClient();
  const slackResponse = await client.users.setPhoto({
    image: squareImageBuffer,
    token: process.env.SLACK_TOKEN,
  });

  await setState({
    imageName: picked.name,
    imageUrl: picked.url,
    changedVia,
    changedAt: Date.now(),
    slackAvatarHash: (slackResponse.profile && slackResponse.profile.avatar_hash) || null,
  });

  console.log(`PFP changed to ${picked.name} via ${changedVia}`);
  return picked.name;
}

module.exports = { rotatePfp };
