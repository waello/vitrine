import { describe, it, expect } from "vitest";
import {
  consistentBusinessName,
  draftSource,
  googleMapsListing,
  inspectSource,
  mapsPin,
  toCanonicalPlatform,
} from "@/lib/vitrine-source";

describe("M2 Universal URL & Share-Text Parser (lib/vitrine-source.ts)", () => {
  it("classifies all 23+ Google Maps URL variants accurately", () => {
    const shortVariants = [
      "https://maps.app.goo.gl/AbCdEf12345",
      "https://goo.gl/maps/XyZ987654",
      "https://share.google/PlaceToken123",
      "https://g.page/cafe-des-delices",
      "https://g.page/cafe-des-delices/review",
      "https://g.page/r/CcAbCdEf123/review",
      "https://g.co/kgs/9aBcDeF",
      "https://maps.app.goo.gl/?link=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FCafe%2BTest%2F%4036.8%2C10.2%2C17z",
      "https://www.google.com/url?q=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FCafe%2BTest%2F%4036.8%2C10.2%2C17z",
      "https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FCafe%2BTest%2F%4036.8%2C10.2%2C17z",
    ];

    for (const url of shortVariants) {
      const parsed = inspectSource(url);
      expect(parsed.platform).toBe("Google Maps");
      expect(parsed.canonicalPlatform).toBe("google_maps");
      expect(parsed.short).toBe(true);
    }

    // Full Google Maps variants across regional TLDs & formats
    const fullPlaceTn = inspectSource(
      "https://www.google.tn/maps/place/Caf%C3%A9+des+D%C3%A9lices/@36.8690,10.3410,17z/data=!3m1!4b1!4m6!3m5!1s0x12e2b4c56c2d1989:0x7d37d0c921bb28e2!8m2!3d36.8691!4d10.3412",
    );
    expect(fullPlaceTn.platform).toBe("Google Maps");
    expect(fullPlaceTn.short).toBe(false);
    expect(fullPlaceTn.name).toBe("Café des Délices");
    expect(fullPlaceTn.featureId).toBe("0x12e2b4c56c2d1989:0x7d37d0c921bb28e2");
    expect(fullPlaceTn.cid).toBe(BigInt("0x7d37d0c921bb28e2").toString());
    expect(mapsPin(fullPlaceTn)).toEqual({ latitude: 36.8691, longitude: 10.3412 });

    // Non-19 TLD like google.be and maps.google.fr/place/...
    const bePlace = inspectSource(
      "https://www.google.be/maps/place/Le+Saf+Saf/@36.878,10.325,17z",
    );
    expect(bePlace.platform).toBe("Google Maps");
    expect(bePlace.name).toBe("Le Saf Saf");

    const mapsSubdomain = inspectSource(
      "https://maps.google.fr/place/Dar+El+Jeld/@36.798,10.171,17z",
    );
    expect(mapsSubdomain.platform).toBe("Google Maps");
    expect(mapsSubdomain.name).toBe("Dar El Jeld");
    expect(mapsSubdomain.url).toContain("/maps/place/Dar+El+Jeld");

    // Empty-segment collapse bug fix: /maps/place//data=...
    const emptySeg = inspectSource(
      "https://www.google.com/maps/place//data=!4m2!3m1!1s0x12e2b4c56c2d1989:0x1234567890abcdef",
    );
    expect(emptySeg.platform).toBe("Google Maps");
    expect(emptySeg.name).toBe("");
    expect(emptySeg.featureId).toBe("0x12e2b4c56c2d1989:0x1234567890abcdef");

    // ?ftid-only URL
    const ftidOnly = inspectSource(
      "https://www.google.com/maps?ftid=0x12e2b4c56c2d1989:0x1234567890abcdef",
    );
    expect(ftidOnly.platform).toBe("Google Maps");
    expect(ftidOnly.featureId).toBe("0x12e2b4c56c2d1989:0x1234567890abcdef");
    expect(ftidOnly.cid).toBe(BigInt("0x1234567890abcdef").toString());

    // ?cid URL
    const cidOnly = inspectSource("https://www.google.com/maps?cid=123456789012345");
    expect(cidOnly.platform).toBe("Google Maps");
    expect(cidOnly.cid).toBe("123456789012345");
    expect(googleMapsListing(cidOnly.url)).toBe(cidOnly.url);

    // ?q=place_id:ChIJ...
    const qPlaceId = inspectSource(
      "https://www.google.com/maps?q=place_id:ChIJN1t_tDeuEmsRUsoyG83frY4",
    );
    expect(qPlaceId.platform).toBe("Google Maps");
    expect(qPlaceId.name).toBe("");
    expect(qPlaceId.placeId).toBe("ChIJN1t_tDeuEmsRUsoyG83frY4");
    expect(qPlaceId.url).toContain("query_place_id=ChIJN1t_tDeuEmsRUsoyG83frY4");

    // ?q=lat,lng
    const qCoords = inspectSource(
      "https://www.google.com/maps?q=36.8780,10.3250",
    );
    expect(qCoords.platform).toBe("Google Maps");
    expect(qCoords.name).toBe("");
    expect(mapsPin(qCoords)).toEqual({ latitude: 36.878, longitude: 10.325 });

    // /maps/embed?pb=... (including pasted iframe HTML)
    const embedIframe = inspectSource(
      `<iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3194!2d10.325!3d36.878!3m3!1m2!1s0x12e2b4c56c2d1989:0x1234567890abcdef!2sCafe%20Marsa!5e0"></iframe>`,
    );
    expect(embedIframe.platform).toBe("Google Maps");
    expect(embedIframe.subKind).toBe("embed");
    expect(embedIframe.name).toBe("Cafe Marsa");
    expect(embedIframe.featureId).toBe("0x12e2b4c56c2d1989:0x1234567890abcdef");
    expect(mapsPin(embedIframe)).toEqual({ latitude: 36.878, longitude: 10.325 });

    // /maps/dir/...
    const dirUrl = inspectSource(
      "https://www.google.com/maps/dir/Tunis/Restaurant+El+Ali/@36.7985,10.1710,16z/data=!4m2!3m1!1s0x12e2b4c56c2d1989:0xabcdef1234567890",
    );
    expect(dirUrl.platform).toBe("Google Maps");
    expect(dirUrl.subKind).toBe("directions");
    expect(dirUrl.name).toBe("Restaurant El Ali");
    expect(dirUrl.featureId).toBe("0x12e2b4c56c2d1989:0xabcdef1234567890");

    // Google Search ludocid & #lrd
    const ludocidUrl = inspectSource(
      "https://www.google.com/search?q=Cafe+Sidi+Chabaane&ludocid=987654321012345",
    );
    expect(ludocidUrl.platform).toBe("Google Maps");
    expect(ludocidUrl.cid).toBe("987654321012345");

    const lrdUrl = inspectSource(
      "https://www.google.tn/search?q=Dar+Zarrouk#lrd=0x12e2b4c56c2d1989:0xabcdef1234567890,1",
    );
    expect(lrdUrl.platform).toBe("Google Maps");
    expect(lrdUrl.featureId).toBe("0x12e2b4c56c2d1989:0xabcdef1234567890");

    // Mobile deep links: intent://, comgooglemaps://, comgooglemapsurl://, geo:
    const intentLink = inspectSource(
      "intent://maps.app.goo.gl/TestToken99#Intent;scheme=https;package=com.google.android.apps.maps;end",
    );
    expect(intentLink.platform).toBe("Google Maps");
    expect(intentLink.short).toBe(true);

    const iosApp = inspectSource(
      "comgooglemaps://?q=Cafe+La+Marsa&center=36.8780,10.3250",
    );
    expect(iosApp.platform).toBe("Google Maps");
    expect(iosApp.name).toBe("Cafe La Marsa");
    expect(mapsPin(iosApp)).toEqual({ latitude: 36.878, longitude: 10.325 });

    const geoLink = inspectSource(
      "geo:36.8065,10.1815?q=36.8065,10.1815(Cafe+Panorama)",
    );
    expect(geoLink.platform).toBe("Google Maps");
    expect(geoLink.name).toBe("Cafe Panorama");
    expect(mapsPin(geoLink)).toEqual({ latitude: 36.8065, longitude: 10.1815 });
  });

  it("extracts URLs from noisy bilingual share text and scheme-less links while preserving balanced parens", () => {
    const shareText = "شوف هذا المقهى الرائع! (https://maps.app.goo.gl/TunisCafe123).";
    const parsed = inspectSource(shareText);
    expect(parsed.platform).toBe("Google Maps");
    expect(parsed.url).toBe("https://maps.app.goo.gl/TunisCafe123");

    const balancedParen = inspectSource(
      "https://www.google.com/maps/place/Cafe+(La+Marsa)/@36.878,10.325,17z",
    );
    expect(balancedParen.platform).toBe("Google Maps");
    expect(balancedParen.name).toBe("Cafe (La Marsa)");

    const schemelessMaps = inspectSource("Regarde maps.app.goo.gl/SousseResto99!");
    expect(schemelessMaps.platform).toBe("Google Maps");
    expect(schemelessMaps.url).toBe("https://maps.app.goo.gl/SousseResto99");

    const schemelessIg = inspectSource("Suivez-nous sur instagram.com/cafe_tunis_official/");
    expect(schemelessIg.platform).toBe("Instagram");
    expect(schemelessIg.handle).toBe("cafe_tunis_official");
  });

  it("classifies Instagram, TikTok, Link-in-Bio, and Website links", () => {
    expect(inspectSource("https://www.instagram.com/cafe_la_marsa/")).toMatchObject({
      platform: "Instagram",
      subKind: "profile",
      handle: "cafe_la_marsa",
      short: false,
    });
    expect(inspectSource("https://instagr.am/cafe_la_marsa/reels/")).toMatchObject({
      platform: "Instagram",
      subKind: "profile",
      handle: "cafe_la_marsa",
    });
    expect(inspectSource("https://www.instagram.com/p/CxYz12345Ab/")).toMatchObject({
      platform: "Instagram",
      subKind: "post",
      shortcode: "CxYz12345Ab",
      short: false,
    });
    expect(inspectSource("https://www.instagram.com/reel/CxYz12345Ab/")).toMatchObject({
      platform: "Instagram",
      subKind: "reel",
      shortcode: "CxYz12345Ab",
    });
    expect(inspectSource("https://www.instagram.com/share/reel/BAcDeFg123")).toMatchObject({
      platform: "Instagram",
      subKind: "share",
      short: true,
    });

    // TikTok preserves /video/<id> and /photo/<id>
    const ttVideo = inspectSource("https://www.tiktok.com/@bistro_tunis/video/7345678901234567890");
    expect(ttVideo).toMatchObject({
      platform: "TikTok",
      subKind: "video",
      handle: "bistro_tunis",
      videoId: "7345678901234567890",
      url: "https://www.tiktok.com/@bistro_tunis/video/7345678901234567890",
      short: false,
    });
    const ttPhoto = inspectSource("https://www.tiktok.com/@bistro_tunis/photo/7345678901234567891");
    expect(ttPhoto.subKind).toBe("photo");
    expect(ttPhoto.url).toContain("/photo/7345678901234567891");

    expect(inspectSource("https://vm.tiktok.com/ZM6AbCdEf/")).toMatchObject({
      platform: "TikTok",
      short: true,
    });
    expect(inspectSource("https://vt.tiktok.com/ZS2AbCdEf/")).toMatchObject({
      platform: "TikTok",
      short: true,
    });
    expect(inspectSource("https://www.tiktok.com/t/ZTR987654/")).toMatchObject({
      platform: "TikTok",
      short: true,
    });

    // Link-in-Bio hubs
    for (const hub of [
      "https://linktr.ee/cafetunis",
      "https://myresto.taplink.ws/",
      "https://beacons.ai/bistrosousse",
      "https://lnksy.me/abc123",
      "https://app.linkmeasy.com/menu/42",
      "https://q.me-qr.com/l/menu123",
      "https://bio.site/patisserietn",
      "https://heylink.me/darzarrouk",
      "https://cafemenu.my.canva.site/",
      "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing",
    ]) {
      const res = inspectSource(hub);
      expect(res.platform).toBe("Link-in-Bio");
      expect(toCanonicalPlatform(res.platform)).toBe("linkinbio");
    }

    // Website
    const web = inspectSource("https://www.restaurant-tunis.tn/menu?lang=fr&utm_source=ig");
    expect(web.platform).toBe("Website");
    expect(web.url).toBe("https://www.restaurant-tunis.tn/menu?lang=fr");
    expect(draftSource("   ")).toBe("");
  });

  it("throws Error on invalid, dangerous, or malformed inputs", () => {
    const badInputs: unknown[] = [
      null,
      undefined,
      "",
      "   ",
      "not a url at all",
      `https://example.tn/${"a".repeat(2050)}`,
      "https://user:pass@www.google.com/maps/place/Cafe",
      "https://www.google.com:8443/maps/place/Cafe",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "ftp://example.tn/menu.pdf",
      "https://www.instagram.com/explore/",
      "https://www.instagram.com/accounts/login/",
      "https://www.instagram.com/direct/inbox/",
      "https://www.google.com/maps",
      "https://www.google.com/maps/",
    ];

    for (const bad of badInputs) {
      expect(() => inspectSource(bad as string)).toThrow(Error);
    }
  });

  it("matches bilingual and hospitality-prefixed business names while rejecting unrelated ones", () => {
    expect(consistentBusinessName("Savorino", "Savorino La Marsa")).toBe(true);
    expect(consistentBusinessName("Café des Délices", "Cafe des Delices - Sidi Bou Said")).toBe(true);
    expect(consistentBusinessName("Restaurant Dar El Jeld", "Dar El Jeld")).toBe(true);
    expect(consistentBusinessName("مقهى الياسمين", "الياسمين")).toBe(true);
    expect(consistentBusinessName("Pizzeria Napoli Sousse", "Napoli Pizzeria")).toBe(true);
    expect(consistentBusinessName("Cafe Tunis", "Restaurant Sousse")).toBe(false);
    expect(consistentBusinessName("Dar El Jeld", "Le Baroque")).toBe(false);
  });

  it("handles T1-URL-06 3-char distinctive brands, normalized Arabic city blocklist, and generic city-only rejection", () => {
    // Distinctive 3-char Tunisian brand names (T1-URL-06)
    expect(consistentBusinessName("Café El Ali", "El Ali - Tunis")).toBe(true);
    expect(consistentBusinessName("Café El Ali", "Café El Ali Tunis")).toBe(true);
    expect(consistentBusinessName("Pâtisserie El Bey", "El Bey Sfax")).toBe(true);
    expect(consistentBusinessName("Café Le Lac", "Le Lac Tunis")).toBe(true);
    expect(consistentBusinessName("مقهى العلي", "العلي تونس")).toBe(true);

    // Generic city-only false positive guards (Latin & Arabic)
    expect(consistentBusinessName("Café Tunis", "Restaurant Tunis")).toBe(false);
    expect(consistentBusinessName("Cafe La Marsa", "Pizzeria La Marsa")).toBe(false);
    expect(consistentBusinessName("مقهى سوسة", "مطعم سوسة الجديد")).toBe(false);
    expect(consistentBusinessName("مقهى الحمامات", "مطعم الحمامات الكبير")).toBe(false);
    expect(consistentBusinessName("مقهى المنستير", "مطعم المنستير المركزي")).toBe(false);
  });

  it("preserves ludocid and #lrd on /maps canonical URLs for round-trip and supports scheme-less maps.google.<tld>", () => {
    const ludo = inspectSource("https://www.google.com/maps?ludocid=9022909940732995810");
    expect(ludo.cid).toBe("9022909940732995810");
    expect(ludo.url).toContain("cid=9022909940732995810");
    const ludoRoundTrip = inspectSource(ludo.url);
    expect(ludoRoundTrip.cid).toBe("9022909940732995810");
    expect(googleMapsListing(ludo.url)).toContain("cid=9022909940732995810");

    const lrd = inspectSource(
      "https://www.google.com/maps#lrd=0x12fd337f5e7ef543:0xd671924e714a0275,1",
    );
    expect(lrd.featureId).toBe("0x12fd337f5e7ef543:0xd671924e714a0275");
    expect(lrd.url).toContain("ftid=");
    const lrdRoundTrip = inspectSource(lrd.url);
    expect(lrdRoundTrip.featureId).toBe("0x12fd337f5e7ef543:0xd671924e714a0275");
    expect(googleMapsListing(lrd.url)).toContain("ftid=");

    // Scheme-less maps.google.<tld> inside noisy share text
    const shareCid = inspectSource("Regarde maps.google.tn/?cid=5444341297773204225!");
    expect(shareCid.platform).toBe("Google Maps");
    expect(shareCid.cid).toBe("5444341297773204225");

    const sharePlace = inspectSource(
      "Lien: maps.google.tn/place/Dar+Zarrouk/@36.8687,10.3414,17z",
    );
    expect(sharePlace.platform).toBe("Google Maps");
    expect(sharePlace.name).toBe("Dar Zarrouk");
    expect(mapsPin(sharePlace)).toEqual({ latitude: 36.8687, longitude: 10.3414 });
  });
});
