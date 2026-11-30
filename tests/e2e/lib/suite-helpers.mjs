/**
 * Shared opaque-box assertion and execution utilities for Tier 1–4 E2E suites.
 * Uses ONLY Node 22 built-in modules.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { REPO_ROOT } from "./ts-loader.mjs";
import { ContractMissingError } from "./contract-loader.mjs";

const OFFLINE_PRELOAD = path.join(REPO_ROOT, "tests", "e2e", "offline-preload.mjs");
const CLI_SCRIPT = path.join(REPO_ROOT, "scripts", "tunisia-ingest.mjs");

/**
 * Runs `fn(tmpDir)` inside a fresh temporary directory and removes it in `finally`.
 */
export async function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vitrine-e2e-"));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Spawns `node scripts/tunisia-ingest.mjs ...` and captures exit code, stdout, and stderr.
 * When `usePreload` is true AND `fixtureBaseUrl` is set, injects `tests/e2e/offline-preload.mjs`
 * so public `https://` fixture URLs run 100% offline.
 * When `usePreload` is false (e.g. `--help`, `discover`, `export`, invalid args), spawns
 * unmodified standalone `node scripts/tunisia-ingest.mjs` directly!
 */
export async function runTunisiaCli(
  args,
  { fixtureBaseUrl, usePreload = false, timeoutMs = 20_000, cwd = REPO_ROOT, testId = "CLI", featureNum = 17 } = {},
) {
  if (!fs.existsSync(CLI_SCRIPT)) {
    throw new ContractMissingError("scripts/tunisia-ingest.mjs", "CLI", testId, featureNum);
  }
  const nodeArgs = [];
  if (usePreload && fixtureBaseUrl) {
    nodeArgs.push("--import", OFFLINE_PRELOAD);
  }
  nodeArgs.push(CLI_SCRIPT, ...args);

  const env = { ...process.env };
  if (fixtureBaseUrl) {
    env.VITRINE_FIXTURE_SERVER = fixtureBaseUrl;
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, nodeArgs, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`CLI timed out after ${timeoutMs}ms: tunisia-ingest.mjs ${args.join(" ")}`));
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/**
 * Invokes `BatchRunner.run(options)` per Interface Contract §4 (supporting static
 * `BatchRunner.run`, instance `new BatchRunner().run`, or exported `runBatch`).
 */
export async function invokeBatchRunner(mod, options, testId, featureNum = 15) {
  if (mod.BatchRunner && typeof mod.BatchRunner.run === "function") {
    return mod.BatchRunner.run(options);
  }
  if (typeof mod.BatchRunner === "function") {
    const inst = new mod.BatchRunner();
    if (typeof inst.run === "function") {
      return inst.run(options);
    }
  }
  if (typeof mod.runBatch === "function") {
    return mod.runBatch(options);
  }
  throw new ContractMissingError("lib/pipeline/batch-runner.ts", "BatchRunner.run", testId, featureNum);
}

/**
 * Asserts the minimum canonical `ExtractedVenue` shape from Interface Contract §1.
 */
export function assertCanonicalVenue(venue, label = "venue") {
  assert.ok(venue && typeof venue === "object", `${label} must be an object`);
  assert.equal(typeof venue.name, "string", `${label}.name must be a string`);
  assert.ok(venue.name.trim().length > 0, `${label}.name must be non-empty`);
  assert.ok(
    venue.kind === "cafe" || venue.kind === "restaurant",
    `${label}.kind must be 'cafe' or 'restaurant', got ${venue.kind}`,
  );
  assert.ok(
    ["google_maps", "instagram", "tiktok", "linkinbio", "website"].includes(venue.platform),
    `${label}.platform must be a canonical SourcePlatform, got ${venue.platform}`,
  );
  assert.ok(
    ["fr", "ar", "en"].includes(venue.language),
    `${label}.language must be fr|ar|en, got ${venue.language}`,
  );
  assert.equal(venue.currency, "TND", `${label}.currency must default to TND`);
  assert.ok(Array.isArray(venue.photos), `${label}.photos must be an array`);
  assert.ok(Array.isArray(venue.gallery), `${label}.gallery must be an array`);
  assert.ok(Array.isArray(venue.reviews), `${label}.reviews must be an array`);
  assert.ok(venue.socialLinks && typeof venue.socialLinks === "object", `${label}.socialLinks must be an object`);
  assert.ok(Array.isArray(venue.menu), `${label}.menu must be an array`);
  assert.ok(Array.isArray(venue.dedupeKeys), `${label}.dedupeKeys must be an array`);
  assert.ok(Array.isArray(venue.diagnostics), `${label}.diagnostics must be an array`);
}

/**
 * Helper to check that a parsed menu contains an item matching regex and optional expected millimes.
 */
export function assertMenuContains(menu, nameRegex, expectedMillimes = undefined) {
  assert.ok(Array.isArray(menu), "menu must be an array");
  const item = menu.find((m) => nameRegex.test(String(m?.name || "")));
  assert.ok(
    item,
    `Expected menu to contain item matching ${nameRegex}; got [${menu.map((m) => m?.name).join(", ")}]`,
  );
  if (expectedMillimes !== undefined) {
    assert.equal(
      item.priceMillimes,
      expectedMillimes,
      `Expected ${item.name} priceMillimes=${expectedMillimes}, got ${item.priceMillimes}`,
    );
  }
  return item;
}

/**
 * Helper to build a valid canonical `ExtractedVenue` object for unit/merge/persistence E2E inputs.
 */
export function makeSampleExtractedVenue(overrides = {}) {
  return {
    name: "Café El Ali",
    kind: "cafe",
    sourceUrl: "https://maps.app.goo.gl/CafeElAli",
    canonicalUrl:
      "https://www.google.com/maps/place/Caf%C3%A9+El+Ali/@36.7985,10.1714,17z/data=!4m6!3m5!1s0x12fd3475e0c3a111:0x4b8e2f90a1c2d301!8m2!3d36.7985!4d10.1714",
    platform: "google_maps",
    placeId: "ChIJ_CafeElAliMedinaTunis01",
    cid: "5444341297773204225",
    featureId: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
    description: "Café traditionnel et terrasse culturelle au cœur de la Médina de Tunis.",
    address: "45 bis Rue Jemaâ Zitouna, Tunis 1006, Tunisia",
    governorate: "Tunis",
    city: "Tunis",
    latitude: 36.7985,
    longitude: 10.1714,
    phone: "+21671321927",
    rating: 4.6,
    reviewCount: 1248,
    language: "fr",
    currency: "TND",
    hours: [
      { day: 1, open: "08:00", close: "23:00" },
      { day: 2, open: "08:00", close: "23:00" },
    ],
    photos: ["https://lh5.googleusercontent.com/p/AF1QipCafeElAliHero=w1200"],
    gallery: ["https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200"],
    reviews: ["Superbe terrasse dans la médina."],
    socialLinks: {
      instagram: "https://www.instagram.com/cafeelali.tn/",
      website: "https://cafe-el-ali.tn/",
    },
    menuUrl: "https://cafe-el-ali.tn/menu",
    menu: [
      {
        name: "Brik au thon",
        category: "Entrées",
        priceMillimes: 8500,
        currency: "TND",
        confidence: 0.95,
      },
      {
        name: "Pizza Margherita",
        category: "Pizzas",
        priceMillimes: 11000,
        currency: "TND",
        variants: [
          { label: "Petit", priceMillimes: 11000 },
          { label: "Grand", priceMillimes: 16000 },
        ],
        confidence: 0.92,
      },
    ],
    dedupeKeys: [
      "place_id:ChIJ_CafeElAliMedinaTunis01",
      "cid:5444341297773204225",
      "ftid:0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
      "phone:+21671321927",
    ],
    diagnostics: [],
    ...overrides,
  };
}
