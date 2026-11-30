import { getVitrineUser } from "../../../../vitrine-auth";
import { database } from "../../../../../lib/vitrine-db";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; item: string }> }) {
  const { slug, item } = await params;
  if (!/^[a-z0-9-]{1,65}$/.test(slug) || !/^[0-9a-f-]{36}$/i.test(item)) return new Response(null, { status: 404 });
  const user = await getVitrineUser();
  const dish = await database().prepare(`
    SELECT m.photo FROM menu m JOIN venues v ON v.id=m.venue
    WHERE m.id=? AND v.slug=? AND (v.published=1 OR v.owner=?)
  `).bind(item, slug, user?.userId ?? null).first<{ photo: string }>();
  if (!dish?.photo) return new Response(null, { status: 404 });
  const content = dish.photo.slice("data:image/jpeg;base64,".length);
  try {
    const bytes = Uint8Array.from(atob(content), value => value.charCodeAt(0));
    return new Response(bytes.buffer, { headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" } });
  } catch {
    return new Response(null, { status: 404 });
  }
}
