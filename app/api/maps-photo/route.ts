// Fetch only an original gallery image from a recognized Google image host.
const ALLOWED_MAPS_PHOTO_RE =
  /^https:\/\/lh[0-9]+\.googleusercontent\.com\/(?:grass-cs(?:-s)?|gps-cs(?:-s)?|gps-proxy|geougc(?:-content|-cs)?|places(?:-api)?|proxy|p|ci|pw|a-?)\/[\w-]{1,1024}(?:\/[\w-]{1,256}){0,2}(?:=[a-z0-9_-]{1,64})?$/i;

export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url") ?? "";
  if (!ALLOWED_MAPS_PHOTO_RE.test(url)) {
    return new Response(null, { status: 400 });
  }
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(14_000)]),
    });
    const type =
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
      "";
    if (
      !response.ok ||
      !response.body ||
      !["image/jpeg", "image/png", "image/webp"].includes(type)
    ) {
      await response.body?.cancel().catch(() => {});
      return new Response(null, { status: 502 });
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 4_000_000) {
        await reader.cancel().catch(() => {});
        return new Response(null, { status: 413 });
      }
      chunks.push(new Uint8Array(value));
    }
    return new Response(new Blob(chunks, { type }), {
      headers: {
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
