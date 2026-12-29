import { desktopCapturer } from 'electron';

export interface ScreenCaptureResult {
  imageBase64: string;
  imageMimeType: 'image/jpeg';
}

/**
 * Captures the primary display as a 720p JPEG for on-demand Vision inspection.
 */
export async function capturePrimaryScreen(): Promise<ScreenCaptureResult | null> {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 1280, height: 720 },
    });
    const primary = sources[0];
    if (!primary) return null;
    const jpegBuf = primary.thumbnail.toJPEG(82);
    if (!jpegBuf || jpegBuf.length === 0) return null;
    return {
      imageBase64: jpegBuf.toString('base64'),
      imageMimeType: 'image/jpeg',
    };
  } catch (err) {
    console.warn('Screen capture failed:', err);
    return null;
  }
}
