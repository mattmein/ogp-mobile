/** Makes a photo small enough for the garden: a phone takes 5 to 12 MB, a plan needs a tenth. */
const LONGEST = 2000;
const QUALITY = 0.85;

export class PhotoError extends Error {}

/**
 * As a JPEG of at most 2000 pixels. Drawing it anew also turns it upright and leaves out what
 * the camera has written into the file, such as the place where it was taken.
 */
export async function shrink(file: Blob): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const scale = Math.min(1, LONGEST / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const pen = canvas.getContext('2d');
    if (!pen) throw new Error('no canvas');
    pen.fillStyle = '#fff'; // JPEG knows no transparency
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', QUALITY));
    if (!small) throw new Error('no picture');
    return await small.arrayBuffer();
  } catch (cause) {
    throw new PhotoError('unreadable', { cause });
  } finally {
    URL.revokeObjectURL(url);
  }
}
