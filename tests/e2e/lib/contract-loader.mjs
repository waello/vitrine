/**
 * Dynamic contract module loader for opaque-box E2E tests.
 *
 * Rules:
 *  - Loads repository modules lazily at test runtime (never at suite parse time).
 *  - NEVER returns stubs, mocks, or silent fallbacks.
 *  - Throws a structured `[CONTRACT_MISSING]` error whenever a required module
 *    or export does not exist yet so unimplemented milestones FAIL loudly.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, registerVitrineTsLoader } from "./ts-loader.mjs";

export class ContractMissingError extends Error {
  constructor(relPath, exportName, testId, featureNum, cause) {
    const label = exportName ? `${relPath}::${exportName}` : relPath;
    const msg = `[CONTRACT_MISSING] ${label} not found (required by ${testId}, Feature #${featureNum})`;
    super(msg, cause ? { cause } : undefined);
    this.name = "ContractMissingError";
    this.relPath = relPath;
    this.exportName = exportName;
    this.testId = testId;
    this.featureNum = featureNum;
  }
}

/**
 * Lazily imports a contract module under repo root and verifies every required export.
 *
 * `requiredExports` entries can be:
 *  - a string: exact required export name (e.g. `"detectTunisiaLocation"`)
 *  - an array of alternative canonical names (e.g. `["ExtractedVenueSchema", "extractedVenueSchema"]`)
 *    when Interface Contracts describe a type/schema without locking casing suffix.
 *    If an array is passed, at least one name MUST exist on the module.
 *
 * @param {string} relPath - Path relative to repository root (e.g. `"lib/tunisia/geography.ts"`)
 * @param {Array<string | string[]>} requiredExports
 * @param {string} testId
 * @param {number | string} featureNum
 * @returns {Promise<Record<string, any>>}
 */
export async function loadContract(relPath, requiredExports = [], testId = "UNKNOWN", featureNum = "?") {
  registerVitrineTsLoader();
  const absPath = path.resolve(REPO_ROOT, relPath);
  if (!fs.existsSync(absPath)) {
    throw new ContractMissingError(relPath, "*", testId, featureNum);
  }

  let mod;
  try {
    mod = await import(pathToFileURL(absPath).href);
  } catch (err) {
    if (err?.code === "ERR_MODULE_NOT_FOUND") {
      throw new ContractMissingError(
        relPath,
        `dependency(${err.message.slice(0, 120)})`,
        testId,
        featureNum,
        err,
      );
    }
    throw new Error(
      `[CONTRACT_LOAD_ERROR] Failed to import ${relPath} (required by ${testId}, Feature #${featureNum}): ${err?.message ?? err}`,
      { cause: err },
    );
  }

  for (const spec of requiredExports) {
    if (Array.isArray(spec)) {
      const found = spec.find((name) => mod[name] !== undefined);
      if (!found) {
        throw new ContractMissingError(relPath, spec.join("|"), testId, featureNum);
      }
    } else if (mod[spec] === undefined) {
      throw new ContractMissingError(relPath, spec, testId, featureNum);
    }
  }

  return mod;
}

/**
 * Picks the first present export from a list of canonical candidates or throws ContractMissingError.
 */
export function pickExport(mod, candidates, relPath, testId, featureNum) {
  for (const name of candidates) {
    if (mod && mod[name] !== undefined) {
      return mod[name];
    }
  }
  throw new ContractMissingError(relPath, candidates.join("|"), testId, featureNum);
}

/**
 * Verifies that a file exists in the repository (for CLI scripts, SQL migrations, Python scripts).
 */
export function requireRepoFile(relPath, testId, featureNum) {
  const absPath = path.resolve(REPO_ROOT, relPath);
  if (!fs.existsSync(absPath)) {
    throw new ContractMissingError(relPath, "file", testId, featureNum);
  }
  return absPath;
}
