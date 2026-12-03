/**
 * Utility to compress images on the client side before uploading or saving to localStorage.
 * Resizes large camera photos to a fast web-optimized resolution (max 1024px, JPEG ~72% quality)
 * and adaptively caps size (~150KB) so mobile uploads to Google Drive / Apps Script are fast and reliable.
 */
export function compressImageFile(
  file: File,
  maxWidth = 1024,
  maxHeight = 1024,
  quality = 0.72
): Promise<{ url: string; name: string }> {
  return new Promise((resolve) => {
    // If not an image, return raw base64 or fallback
    if (!file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = (e) => resolve({ url: e.target?.result as string, name: file.name });
      reader.readAsDataURL(file);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      resolve({ url: '', name: file.name });
    };
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      const img = new Image();
      img.onerror = () => {
        resolve({ url: dataUrl, name: file.name });
      };
      img.onload = () => {
        let { width, height } = img;

        // Calculate proportional dimensions
        if (width > maxWidth || height > maxHeight) {
          if (width > height) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          } else {
            width = Math.round((width * maxHeight) / height);
            height = maxHeight;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ url: dataUrl, name: file.name });
          return;
        }

        // Fill background white in case of PNG transparency
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let currentQuality = quality;
        let compressedDataUrl = canvas.toDataURL('image/jpeg', currentQuality);

        // Adaptive size guard: keep base64 under ~220KB (~165KB binary) for fast & reliable mobile uploads
        const MAX_DATA_URL_LENGTH = 220000;
        if (compressedDataUrl.length > MAX_DATA_URL_LENGTH && currentQuality > 0.55) {
          currentQuality = 0.58;
          compressedDataUrl = canvas.toDataURL('image/jpeg', currentQuality);
        }
        if (compressedDataUrl.length > MAX_DATA_URL_LENGTH && (width > 800 || height > 800)) {
          const scale = 800 / Math.max(width, height);
          const smallCanvas = document.createElement('canvas');
          smallCanvas.width = Math.round(width * scale);
          smallCanvas.height = Math.round(height * scale);
          const smallCtx = smallCanvas.getContext('2d');
          if (smallCtx) {
            smallCtx.fillStyle = '#FFFFFF';
            smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
            smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
            compressedDataUrl = smallCanvas.toDataURL('image/jpeg', 0.55);
          }
        }

        resolve({ url: compressedDataUrl, name: file.name });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
