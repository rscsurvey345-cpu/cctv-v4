/**
 * Utility to compress images on the client side before saving to Firestore.
 * Uses compact web-optimized sizing (max 640px, JPEG ~55% quality, target <= 45KB)
 * to minimize Firestore Enterprise 4KB read-unit consumption (~75% fewer read units per photo)
 * while keeping scale, crane, and fallen-cane photos crisp and legible on mobile and desktop.
 */
export function compressImageFile(
  file: File,
  maxWidth = 640,
  maxHeight = 640,
  quality = 0.55
): Promise<{ url: string; name: string }> {
  return new Promise((resolve) => {
    const HARD_CAP_LENGTH = 58000;
    const TARGET_LENGTH = 45000;

    if (!file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onerror = () => resolve({ url: '', name: file.name });
      reader.onload = (e) => resolve({ url: (e.target?.result as string) || '', name: file.name });
      reader.readAsDataURL(file);
      return;
    }

    const renderResized = (
      source: HTMLImageElement | HTMLCanvasElement,
      srcW: number,
      srcH: number,
      maxDim: number,
      jpegQuality: number
    ): string => {
      let width = srcW;
      let height = srcH;
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);
      return canvas.toDataURL('image/jpeg', jpegQuality);
    };

    const reader = new FileReader();
    reader.onerror = () => {
      resolve({ url: '', name: file.name });
    };
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      const img = new Image();
      img.onerror = () => {
        resolve({ url: dataUrl.length <= HARD_CAP_LENGTH ? dataUrl : '', name: file.name });
      };
      img.onload = () => {
        const baseMaxDim = Math.max(maxWidth, maxHeight);
        let compressed = renderResized(img, img.width, img.height, baseMaxDim, quality);

        if (!compressed) {
          resolve({ url: dataUrl.length <= HARD_CAP_LENGTH ? dataUrl : '', name: file.name });
          return;
        }

        if (compressed.length > TARGET_LENGTH) {
          compressed = renderResized(img, img.width, img.height, Math.min(baseMaxDim, 560), 0.48);
        }

        if (compressed.length > TARGET_LENGTH) {
          compressed = renderResized(img, img.width, img.height, 480, 0.42);
        }

        if (compressed.length > HARD_CAP_LENGTH) {
          compressed = renderResized(img, img.width, img.height, 400, 0.36);
        }

        resolve({ url: compressed, name: file.name });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
