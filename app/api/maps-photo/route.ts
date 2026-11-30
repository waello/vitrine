// Fetch only an original gallery image from a recognized Google image host.
export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url") ?? "";
  if (!/^https:\/\/lh[0-9]+\.googleusercontent\.com\/(?:grass-cs|gps-cs-s|geougc|p)\/[\w-]{1,1024}=w1200$/.test(url)) {
    return new Response(null, { status: 400 });
  }
  try {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(14000)]) });
    const type = response.headers.get("content-type")?.split(";")[0] || "";
    if (!response.ok || !response.body || !["image/jpeg", "image/png", "image/webp"].includes(type)) {
      await response.body?.cancel();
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
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(new Uint8Array(value));
    }
    return new Response(new Blob(chunks, { type }), { headers: { "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return new Response(null, { status: 502 });
  }
}
