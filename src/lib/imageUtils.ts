/**
 * Utility to compress images on the client side before saving to Firestore.
 * Resizes large camera photos to a crisp web-optimized resolution (max 960px, JPEG ~70% quality)
 * and adaptively caps data URL length under 185KB so two photos fit comfortably in Firestore (< 1MB limit)
 * and load/save almost instantaneously on mobile and desktop.
 */
export function compressImageFile(
  file: File,
  maxWidth = 960,
  maxHeight = 960,
  quality = 0.7
): Promise<{ url: string; name: string }> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onerror = () => resolve({ url: '', name: file.name });
      reader.onload = (e) => resolve({ url: (e.target?.result as string) || '', name: file.name });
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
        resolve({ url: dataUrl.length <= 240000 ? dataUrl : '', name: file.name });
      };
      img.onload = () => {
        let { width, height } = img;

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
          resolve({ url: dataUrl.length <= 240000 ? dataUrl : '', name: file.name });
          return;
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const MAX_DATA_URL_LENGTH = 185000;
        let compressedDataUrl = canvas.toDataURL('image/jpeg', quality);

        if (compressedDataUrl.length > MAX_DATA_URL_LENGTH) {
          compressedDataUrl = canvas.toDataURL('image/jpeg', 0.56);
        }

        if (compressedDataUrl.length > MAX_DATA_URL_LENGTH && (width > 720 || height > 720)) {
          const scale = 720 / Math.max(width, height);
          const smallCanvas = document.createElement('canvas');
          smallCanvas.width = Math.round(width * scale);
          smallCanvas.height = Math.round(height * scale);
          const smallCtx = smallCanvas.getContext('2d');
          if (smallCtx) {
            smallCtx.fillStyle = '#FFFFFF';
            smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
            smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
            compressedDataUrl = smallCanvas.toDataURL('image/jpeg', 0.52);
          }
        }

        if (compressedDataUrl.length > 240000) {
          const scale = 560 / Math.max(width, height);
          const tinyCanvas = document.createElement('canvas');
          tinyCanvas.width = Math.max(1, Math.round(width * scale));
          tinyCanvas.height = Math.max(1, Math.round(height * scale));
          const tinyCtx = tinyCanvas.getContext('2d');
          if (tinyCtx) {
            tinyCtx.fillStyle = '#FFFFFF';
            tinyCtx.fillRect(0, 0, tinyCanvas.width, tinyCanvas.height);
            tinyCtx.drawImage(canvas, 0, 0, tinyCanvas.width, tinyCanvas.height);
            compressedDataUrl = tinyCanvas.toDataURL('image/jpeg', 0.48);
          }
        }

        resolve({ url: compressedDataUrl, name: file.name });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
