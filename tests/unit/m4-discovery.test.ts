import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  discoverTunisiaSeeds,
  discoverTunisiaSeedsFromRecords,
  discoverTunisiaSeedsFromSource,
  resolveGovernorateFilter,
} from "../../lib/pipeline/discovery";

const REPO_ROOT = resolve(process.cwd());
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("M4 Discovery — Tunisia 24-Governorate Seeds & Aliases", () => {
  it("resolves all 24 governorates via EN/FR/AR/code aliases and rejects unknown governorates", () => {
    expect(resolveGovernorateFilter("all")).toHaveLength(24);
    expect(resolveGovernorateFilter("Tunisia")).toHaveLength(24);
    expect(resolveGovernorateFilter("TN-11")[0].name).toBe("Tunis");
    expect(resolveGovernorateFilter("سوسة")[0].name).toBe("Sousse");
    expect(resolveGovernorateFilter("Beja")[0].name).toBe("Béja");
    expect(resolveGovernorateFilter("القيروان")[0].name).toBe("Kairouan");
    expect(resolveGovernorateFilter("Tunis, Sfax")).toHaveLength(2);

    expect(() => resolveGovernorateFilter("Atlantis")).toThrow(
      /Atlantis/i,
    );
  });

  it("generates deterministic seeds covering all 24 governorates when governorate=all", () => {
    const seeds = discoverTunisiaSeeds({ governorate: "all", kind: "all" });
    expect(seeds.length).toBeGreaterThanOrEqual(48);

    const distinctGovs = new Set(seeds.map((s) => s.governorate.toLowerCase()));
    expect(distinctGovs.size).toBe(24);

    // All URLs unique
    const uniqueUrls = new Set(seeds.map((s) => s.url));
    expect(uniqueUrls.size).toBe(seeds.length);
  });

  it("filters by governorate and kind (cafe vs restaurant) and supports Arabic queries", () => {
    const sousseCafes = discoverTunisiaSeeds({
      governorate: "Sousse",
      kind: "cafe",
      includeArabicQueries: true,
    });
    expect(sousseCafes.length).toBeGreaterThan(0);
    expect(sousseCafes.every((s) => s.governorate === "Sousse")).toBe(true);
    expect(sousseCafes.every((s) => s.kind === "cafe")).toBe(true);
    expect(sousseCafes.some((s) => s.query?.includes("مقهى"))).toBe(true);
  });

  it("loads Vitrine 8-tuple place-index records, keeps linktr.ee & no-website Tunisia venues, and drops non-Tunisia coordinates", () => {
    const rows = [
      // Sfax cafe with NO website or social -> must synthesize Maps search URL
      [34.7406, 10.7603, "Café Populaire Sfax", "", "+21674111222", "Avenue Hedi Chaker, Sfax", "", ""],
      // Carthage restaurant with linktr.ee
      [36.8528, 10.3233, "Bistro Carthage", "https://linktr.ee/bistrocarthage", "+21671999888", "Carthage, Tunis", "", ""],
      // Paris restaurant -> outside Tunisia bbox, must be filtered out
      [48.8566, 2.3522, "Le Petit Paris", "https://lepetitparis.fr", "", "Paris", "", ""],
    ];

    const seeds = discoverTunisiaSeedsFromRecords(rows, {
      governorate: "all",
      kind: "all",
    });
    expect(seeds).toHaveLength(2);

    const sfax = seeds.find((s) => s.governorate === "Sfax");
    expect(sfax).toBeDefined();
    expect(sfax?.kind).toBe("cafe");
    expect(sfax?.url).toContain("google.com/maps/search");

    const carthage = seeds.find((s) => s.governorate === "Tunis");
    expect(carthage).toBeDefined();
    expect(carthage?.url).toBe("https://linktr.ee/bistrocarthage");
  });

  it("loads external JSONL and CSV discovery sources via discoverTunisiaSeedsFromSource", async () => {
    const dir = makeTempDir("vitrine-m4-disc-");
    const jsonlPath = join(dir, "places.jsonl");
    writeFileSync(
      jsonlPath,
      [
        JSON.stringify({
          name: "Salon de Thé El Jem",
          lat: 35.296,
          lon: 10.706,
          address: "El Jem, Mahdia",
          category: "coffee_shop",
        }),
        JSON.stringify({
          name: "Restaurant Le Port",
          lat: 37.2744,
          lon: 9.8739,
          address: "Bizerte",
          category: "restaurant",
          website: "https://leport-bizerte.tn",
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    const mahdiaCafes = await discoverTunisiaSeedsFromSource({
      sourcePath: jsonlPath,
      governorate: "Mahdia",
      kind: "cafe",
    });
    expect(mahdiaCafes).toHaveLength(1);
    expect(mahdiaCafes[0].governorate).toBe("Mahdia");
    expect(mahdiaCafes[0].kind).toBe("cafe");

    const allSeeds = await discoverTunisiaSeedsFromSource({
      sourcePath: jsonlPath,
      governorate: "all",
      kind: "all",
    });
    expect(allSeeds).toHaveLength(2);
  });
});

describe("M4 Discovery — scripts/build-place-index.py stdlib verification", () => {
  it("runs --help cleanly without pyarrow/overturemaps and preserves no-website + linktr.ee venues and functional query params", () => {
    const scriptPath = join(REPO_ROOT, "scripts/build-place-index.py");
    const pyEnv = { ...process.env, PYTHONDONTWRITEBYTECODE: "1" };
    const helpOut = execFileSync("python3", ["-B", scriptPath, "--help"], {
      encoding: "utf8",
      env: pyEnv,
    });
    expect(helpOut).toContain("--region");
    expect(helpOut).toContain("--format");
    expect(helpOut).toContain("--out");

    const dir = makeTempDir("vitrine-m4-py-");
    const probeScript = `
import importlib.util, json, sqlite3, sys
from pathlib import Path
from urllib.parse import urlsplit
spec = importlib.util.spec_from_file_location("bpi", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

assert "Tunisia" in mod.REGIONS
assert mod.REGIONS["Tunisia"] == (7.52, 30.23, 11.60, 37.55)

cleaned = mod.clean_url(urlsplit(
  "https://menu.example.tn/carte?menu_id=42&site=sfax&sid=99&size=large&signature=abc&reference=r1"
  "&utm_source=ig&mc_eid=xyz&fbclid=123&gclid=456&si=track&ref=ig&src=fb"
))
assert "menu_id=42" in cleaned
assert "site=sfax" in cleaned
assert "sid=99" in cleaned
assert "size=large" in cleaned
assert "signature=abc" in cleaned
assert "reference=r1" in cleaned
for stripped in ("utm_source", "mc_eid", "fbclid", "gclid", "si=track", "ref=ig", "src=fb"):
  assert stripped not in cleaned, f"Expected {stripped} to be stripped from {cleaned}"

no_web = {
  "id": "tn-sfax-1",
  "bbox": {"xmin": 10.76, "ymin": 34.74, "xmax": 10.76, "ymax": 34.74},
  "names": {"primary": "Café Sfax Populaire"},
  "basic_category": "coffee_shop",
  "operating_status": "open",
  "confidence": 0.85,
  "phones": ["+21674000111"],
  "addresses": [{"freeform": "Avenue Habib Bourguiba", "locality": "Sfax"}],
  "websites": [],
  "socials": [],
}
row1 = mod.listing(no_web, mod.REGIONS["Tunisia"])
assert row1 is not None, "no-website venue must be retained"

linktree_place = {
  "id": "tn-carthage-2",
  "bbox": {"xmin": 10.32, "ymin": 36.85, "xmax": 10.32, "ymax": 36.85},
  "names": {"primary": "Bistro Carthage"},
  "basic_category": "restaurant",
  "operating_status": "open",
  "confidence": 0.90,
  "websites": ["https://linktr.ee/bistrocarthage?menu=main&utm_source=ig"],
  "socials": ["https://www.instagram.com/bistro_carthage/"],
}
row2 = mod.listing(linktree_place, mod.REGIONS["Tunisia"])
assert row2 is not None
assert "linktr.ee/bistrocarthage?menu=main" in row2[3]
assert "utm_source" not in row2[3]

out_dir = Path(sys.argv[2])
recs = {
  "tn-sfax-1": mod.listing_record(no_web, mod.REGIONS["Tunisia"]),
  "tn-carthage-2": mod.listing_record(linktree_place, mod.REGIONS["Tunisia"]),
}
mod.write_output(recs, ["Tunisia"], mod.RELEASE, out_dir / "idx.json", "json")
mod.write_output(recs, ["Tunisia"], mod.RELEASE, out_dir / "idx.jsonl", "jsonl")
mod.write_output(recs, ["Tunisia"], mod.RELEASE, out_dir / "idx.sqlite", "sqlite")

j = json.loads((out_dir / "idx.json").read_text(encoding="utf-8"))
assert len(j["rows"]) == 2
assert all(len(r) == 8 for r in j["rows"])

jl = [json.loads(l) for l in (out_dir / "idx.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
assert len(jl) == 2

conn = sqlite3.connect(str(out_dir / "idx.sqlite"))
cnt = conn.execute("SELECT COUNT(*) FROM places").fetchone()[0]
conn.close()
assert cnt == 2
print("OK")
`;
    const probeOut = execFileSync(
      "python3",
      ["-B", "-c", probeScript, scriptPath, dir],
      { encoding: "utf8", env: pyEnv },
    );
    expect(probeOut.trim()).toBe("OK");
  }, 15_000);
});
