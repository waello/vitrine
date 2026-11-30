// Normalize local illumination so faded ink survives shadows on a photographed board.
export async function enhanceMenuPhoto(blob: Blob) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing unavailable.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { width, height } = canvas;
    const pixels = context.getImageData(0, 0, width, height);
    const stride = width + 1;
    const integral = new Uint32Array(stride * (height + 1));
    const gray = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      let sum = 0;
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const offset = i * 4;
        gray[i] = (.3 * pixels.data[offset] + .59 * pixels.data[offset + 1] + .11 * pixels.data[offset + 2]);
        sum += gray[i];
        integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + sum;
      }
    }
    const radius = Math.max(16, Math.round(Math.min(width, height) / 12));
    for (let y = 0; y < height; y++) {
      const top = Math.max(0, y - radius), bottom = Math.min(height, y + radius + 1);
      for (let x = 0; x < width; x++) {
        const left = Math.max(0, x - radius), right = Math.min(width, x + radius + 1);
        const sum = integral[bottom * stride + right] - integral[top * stride + right]
          - integral[bottom * stride + left] + integral[top * stride + left];
        const mean = sum / ((bottom - top) * (right - left));
        const i = y * width + x;
        const value = 230 + 3 * (gray[i] - mean);
        pixels.data[i * 4] = pixels.data[i * 4 + 1] = pixels.data[i * 4 + 2] = value;
      }
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  } finally { image.close(); }
}

// Small price stickers often survive in photos whose handwriting OCR cannot read.
// Require both menu vocabulary and multiple similar, aligned rectangular labels.
export async function hasMenuPriceTags(blob: Blob, text: string) {
  if (!/\b(?:boissons?|drinks?|desserts?|suppléments?|sandwichs?|pizzas?|salades?|menu|carte)\b/iu.test(text)) return false;
  const image = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 480 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.max(1, Math.round(image.width * scale));
    const height = canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(image, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const mask = new Uint8Array(width * height);
    for (let i = 0; i < mask.length; i++) {
      const [r, g, b] = [pixels[i*4], pixels[i*4+1], pixels[i*4+2]];
      const low = Math.min(r, g, b);
      mask[i] = Number(low > 135 && Math.max(r, g, b) - low < 75);
    }
    const stack = new Int32Array(mask.length);
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    for (let seed = 0; seed < mask.length; seed++) {
      if (!mask[seed]) continue;
      let length = 1, area = 0, left = width, right = 0, top = height, bottom = 0;
      stack[0] = seed;
      mask[seed] = 0;
      while (length) {
        const i = stack[--length], x = i % width, y = Math.floor(i / width);
        area++;
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
        for (const neighbor of [x ? i-1 : -1, x+1 < width ? i+1 : -1, i-width, i+width]) {
          if (!mask[neighbor]) continue;
          mask[neighbor] = 0;
          stack[length++] = neighbor;
        }
      }
      const w = right-left+1, h = bottom-top+1;
      if (h >= 2 && h <= height*.06 && w >= 7 && w/h >= 1.6 && w/h <= 6.5 && area/(w*h) > .67) boxes.push({ x:left, y:top, w, h });
    }
    return boxes.some(box => {
      const aligned = boxes.filter(b => Math.abs(box.x - b.x) < box.w*.42 && b.w > .55*box.w && b.w < 1.6*box.w && b.h > .5*box.h && b.h < 1.8*box.h);
      return aligned.length >= 5 && Math.max(...aligned.map(b => b.y)) - Math.min(...aligned.map(b => b.y)) > box.h * 4;
    });
  } finally { image.close(); }
}
