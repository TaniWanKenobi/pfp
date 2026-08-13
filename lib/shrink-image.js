// Browser-side auto-resize: downscales an oversized image on a canvas until
// it fits under maxBytes, encoding as JPEG. Returns a Blob, or null if even
// the smallest attempt is too big (practically impossible for real photos).
// Slack avatars end up 400x400, so even the smallest rung here loses nothing.
export async function shrinkImage(file, maxBytes) {
  const bitmap = await createImageBitmap(file);
  try {
    const longestSides = [2048, 1600, 1200, 900, 700, 500];
    for (const target of longestSides) {
      const scale = Math.min(1, target / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
      if (blob && blob.size <= maxBytes) return blob;
    }
    return null;
  } finally {
    if (bitmap.close) bitmap.close();
  }
}
