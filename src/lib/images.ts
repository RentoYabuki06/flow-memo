export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_IMAGES = 10;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

export const IMAGE_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** 拡張子や自己申告の種類ではなく、先頭バイトで判定する。SVGはスクリプトを含められるため受け付けない。 */
export function sniffImage(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export type CheckedImage = { blob: Blob; mime: string; size: number; width: number; height: number };

export async function checkImage(file: Blob): Promise<CheckedImage> {
  if (file.size > MAX_IMAGE_BYTES) throw new Error("画像は1枚10MBまでです。");
  const mime = sniffImage(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!mime) throw new Error("PNG・JPEG・WebP・GIFの画像だけ添付できます。");
  // 元のファイルが移動・削除されても読めるよう、中身を写し取る
  const blob = new Blob([await file.arrayBuffer()], { type: mime });
  let width = 0;
  let height = 0;
  try {
    const bmp = await createImageBitmap(blob);
    width = bmp.width;
    height = bmp.height;
    bmp.close();
  } catch {
    throw new Error("画像を読み込めませんでした。ファイルが壊れている可能性があります。");
  }
  return { blob, mime, size: blob.size, width, height };
}
