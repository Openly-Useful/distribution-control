#!/usr/bin/env node

import {
  buildOutputs,
  generatedDrift,
  loadControlData,
  loadSiteProjection,
  validateSiteProjection,
} from "./lib.mjs";

function options(argv) {
  const parsed = { siteProjection: process.env.OPENLY_USEFUL_SITE_PUBLISHER_MANIFEST ?? null };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--site-projection" && argv[index + 1]) parsed.siteProjection = argv[++index];
    else throw new Error("Usage: check.mjs [--site-projection <path>]");
  }
  return parsed;
}

try {
  const selected = options(process.argv.slice(2));
  const data = loadControlData();
  const errors = [...data.errors];
  if (data.valid) errors.push(...generatedDrift(buildOutputs(data)));
  let siteProjection = "not-checked";
  if (selected.siteProjection && data.publisher) {
    const loaded = loadSiteProjection(selected.siteProjection);
    errors.push(...loaded.errors);
    if (loaded.projection) {
      const result = validateSiteProjection(loaded.projection, data.publisher);
      errors.push(...result.errors);
      siteProjection = result.valid ? "matched" : "mismatch";
    }
  }
  if (errors.length > 0) {
    process.stderr.write(`${[...new Set(errors)].map((error) => `- ${error}`).join("\n")}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`Distribution control valid: ${data.components.length} components; site projection ${siteProjection}.\n`);
    process.stdout.write("Founder-authorized external publication is enabled; provider-specific requirements remain independently enforced.\n");
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
