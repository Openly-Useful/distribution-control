import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  buildOutputs,
  controlRoot,
  generatedDrift,
  loadControlData,
  publicPublisherProjection,
  validateSiteProjection,
} from "../scripts/lib.mjs";

test("canonical publisher and all component records validate", () => {
  const data = loadControlData();
  assert.deepEqual(data.errors, []);
  assert.equal(data.valid, true);
  assert.equal(data.components.length, 7);
  assert.equal(data.publisher.legal.status, "active");
  assert.equal(data.publisher.legal.activeName, "Openly Useful LLC");
  assert.equal(data.publisher.legal.currentOperator.type, "founder-individual");
  assert.equal(data.publisher.publication.externalPublicationAllowed, true);
  assert.equal(data.publisher.publication.authorization, "granted");
  assert.equal(data.publisher.publication.authorizationBasis, "founder-owner-direct");
  assert.equal(data.publisher.domains.publicAuthority, "openlyuseful.org");
});

test("RunGlance preserves founder ownership without an assignment requirement", () => {
  const data = loadControlData();
  const runglance = data.components.find((component) => component.id === "runglance");
  assert.deepEqual(runglance.ownership, {
    model: "founder-personal",
    assignmentRequired: false,
    plannedCompanyRole: "publisher-operator-licensee",
  });
});

test("MCP and skill identities are globally unique and correctly namespaced", () => {
  const data = loadControlData();
  assert.equal(data.valid, true);
  const skills = data.components.flatMap((component) => component.skills.map((skill) => skill.name));
  const mcps = data.components.filter((component) => component.mcp).map((component) => component.mcp.registryName);
  const packages = data.components.filter((component) => component.mcp).map((component) => component.mcp.packageName);
  assert.equal(new Set(skills).size, skills.length);
  assert.equal(new Set(mcps).size, mcps.length);
  assert.equal(new Set(packages).size, packages.length);
  assert.ok(mcps.every((name) => name.startsWith("org.openlyuseful/")));
  assert.ok(packages.every((name) => name.startsWith("@openly-useful/")));
});

test("generated plans are deterministic, non-mutating plans", () => {
  const data = loadControlData();
  const first = buildOutputs(data);
  const second = buildOutputs(data);
  assert.deepEqual([...first], [...second]);
  const host = JSON.parse(first.get("host-install-plan.json"));
  const mcp = JSON.parse(first.get("mcp-registry-plan.json"));
  assert.equal(host.mutatesHostConfiguration, false);
  assert.deepEqual(host.actions, []);
  assert.deepEqual(mcp.actions, []);
  assert.equal(mcp.externalPublicationAllowed, true);
  assert.ok(mcp.servers.some((server) => server.registryName === "org.openlyuseful/runglance"));
  assert.ok(mcp.servers.some((server) => server.registryName === "org.openlyuseful/project-status"));
});

test("site publisher projection must match every public identity surface", () => {
  const data = loadControlData();
  const projection = publicPublisherProjection(data.publisher);
  assert.deepEqual(validateSiteProjection(projection, data.publisher), {
    valid: true,
    errors: [],
    expected: projection,
  });
  const mismatch = structuredClone(projection);
  mismatch.namespaces.npm = "@wrong";
  assert.deepEqual(validateSiteProjection(mismatch, data.publisher).errors, ["site publisher projection differs from the canonical generated projection"]);
});

test("schemas parse and generated files match canonical inputs", () => {
  for (const name of ["publisher.schema.json", "component.schema.json"]) {
    assert.doesNotThrow(() => JSON.parse(readFileSync(join(controlRoot, "schemas", name), "utf8")));
  }
  const data = loadControlData();
  assert.deepEqual(generatedDrift(buildOutputs(data)), []);
});
