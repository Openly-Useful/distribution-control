#!/usr/bin/env node

import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildOutputs, generatedRoot, loadControlData } from "./lib.mjs";

const data = loadControlData();
if (!data.valid) {
  process.stderr.write(`${data.errors.map((error) => `- ${error}`).join("\n")}\n`);
  process.exitCode = 1;
} else {
  mkdirSync(generatedRoot, { recursive: true });
  const outputs = buildOutputs(data);
  for (const [name, contents] of outputs) {
    const path = join(generatedRoot, name);
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, contents, { mode: 0o644 });
    renameSync(temporary, path);
  }
  process.stdout.write(`Generated ${outputs.size} provider-neutral plans and readiness views.\n`);
  process.stdout.write("No plugin, registry, package, marketplace, website, or host state was changed.\n");
}
