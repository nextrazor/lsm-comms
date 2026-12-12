export type PhotoUploadQuality = "fast" | "full";
const COMPRESSIBLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
const mimeOf = (file: File) => (file.type || "").split(";")[0]!.trim().toLowerCase();

export const isCompressibleImage = (file: File): boolean =>
  COMPRESSIBLE_IMAGE_TYPES.has(mimeOf(file));
export const isPreviewableImage = (file: File): boolean => mimeOf(file).startsWith("image/");

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Не удалось декодировать изображение"));
    };
    img.src = url;
  });
}

export async function getImageDimensions(
  file: File,
): Promise<{ width: number; height: number } | null> {
  if (!isPreviewableImage(file)) return null;
  try {
    const img = await loadImageElement(file);
    return img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight }
      : null;
  } catch {
    return null;
  }
}

function replaceExtensionWithJpg(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return `${(dot > 0 ? fileName.slice(0, dot) : fileName) || "photo"}.jpg`;
}

export async function prepareFileForUpload(
  file: File,
  quality: PhotoUploadQuality,
  options?: { maxDimension?: number; jpegQuality?: number },
): Promise<File> {
  if (quality === "full" || !isCompressibleImage(file)) return file;
  const maxDim = options?.maxDimension ?? 1600;
  const jpegQuality = options?.jpegQuality ?? 0.82;
  try {
    const img = await loadImageElement(file);
    const srcW = img.naturalWidth;
    const srcH = img.naturalHeight;
    if (srcW <= 0 || srcH <= 0) return file;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // White background so transparent PNGs don't turn black when encoded to JPEG
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((r) => resolve(r), "image/jpeg", jpegQuality),
    );
    if (!blob || (targetW >= srcW && targetH >= srcH && blob.size >= file.size)) return file;
    return new File([blob], replaceExtensionWithJpg(file.name), {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}
