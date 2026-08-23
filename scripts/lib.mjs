import {
  existsSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const controlRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const generatedRoot = join(controlRoot, "generated");
const publisherPath = join(controlRoot, "publisher", "publisher.json");
const componentsRoot = join(controlRoot, "components");
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const mcpName = /^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/;
const externalStates = new Set(["blocked-formation", "planned", "published", "hold", "not-applicable"]);
const secretPatterns = [
  /\/Users\//,
  /BEGIN [A-Z ]*PRIVATE KEY/,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
];

function posix(path) {
  return path.split(sep).join("/");
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortValue(value[key])]));
  }
  return value;
}

export function stableJson(value) {
  return `${JSON.stringify(sortValue(value), null, 2)}\n`;
}

function readJson(path, errors) {
  try {
    const raw = readFileSync(path, "utf8");
    for (const pattern of secretPatterns) {
      if (pattern.test(raw)) errors.push(`${posix(relative(controlRoot, path))} contains a forbidden private or secret pattern`);
    }
    return JSON.parse(raw);
  } catch (error) {
    errors.push(`${posix(relative(controlRoot, path))} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function https(value, label, errors, { nullable = false } = {}) {
  if (nullable && value === null) return;
  if (typeof value !== "string" || !value.startsWith("https://")) errors.push(`${label} must be an HTTPS URL`);
}

function relativePath(value, label, errors, { nullable = false } = {}) {
  if (nullable && value === null) return;
  if (typeof value !== "string" || !value || value.startsWith("/") || value.includes("\\")) {
    errors.push(`${label} must be a non-empty portable relative path`);
  }
}

function validatePublisher(publisher, errors) {
  if (!publisher || typeof publisher !== "object" || Array.isArray(publisher)) return;
  if (publisher.schemaVersion !== 1) errors.push("publisher.schemaVersion must be 1");
  if (publisher.id !== "openly-useful" || publisher.displayName !== "Openly Useful") errors.push("publisher identity must be Openly Useful");
  if (publisher.authorityManifest !== "https://openlyuseful.org/publisher/manifest.json") {
    errors.push("publisher.authorityManifest must be the canonical .org projection endpoint");
  }
  if (publisher.legal?.plannedName !== "Openly Useful LLC") errors.push("publisher legal plannedName must be Openly Useful LLC");
  if (publisher.legal?.status === "formation-pending") {
    if (publisher.legal.activeName !== null) errors.push("formation-pending publisher cannot declare an active legal name");
    if (publisher.legal?.currentOperator?.type !== "founder-individual") errors.push("formation-pending publisher must identify the founder-individual as current operator");
    if (publisher.publication?.externalPublicationAllowed !== true) errors.push("founder-operated publisher must allow authorized external publication during formation");
    if (publisher.publication?.authorization !== "granted") errors.push("founder-operated publisher authorization must be granted");
    if (publisher.publication?.authorizationBasis !== "founder-owner-direct") errors.push("formation-pending publication must use the founder-owner-direct authorization basis");
    if (publisher.publication?.effectiveWhileFormationPending !== true) errors.push("founder authorization must be effective while formation is pending");
  } else if (publisher.legal?.status !== "active") {
    errors.push("publisher legal status must be formation-pending or active");
  }
  if (publisher.legal?.currentOperator?.operatingAs !== "Openly Useful") errors.push("current operator must operate as Openly Useful");
  if (publisher.domains?.studio !== "https://openlyuseful.com") errors.push("publisher Studio domain must be https://openlyuseful.com");
  if (publisher.domains?.openSource !== "https://openlyuseful.org") errors.push("publisher Open Source domain must be https://openlyuseful.org");
  if (publisher.domains?.publicAuthority !== "openlyuseful.org") errors.push("publisher public authority must be openlyuseful.org");
  if (publisher.namespaces?.npm !== "@openly-useful") errors.push("publisher npm namespace must be @openly-useful");
  if (publisher.namespaces?.openSourceMcp !== "org.openlyuseful") errors.push("publisher open-source MCP namespace must be org.openlyuseful");
  if (publisher.namespaces?.reservedStudioMcp !== "com.openlyuseful") errors.push("publisher Studio MCP namespace must be com.openlyuseful");
  if (publisher.contacts?.public !== "hello@openlyuseful.org") errors.push("publisher public contact must be hello@openlyuseful.org");
  for (const key of ["privacy", "terms", "security", "support"]) https(publisher.policies?.[key], `publisher.policies.${key}`, errors);
  for (const key of ["privacy", "terms", "security", "support"]) https(publisher.policyMirrors?.[key], `publisher.policyMirrors.${key}`, errors);
  https(publisher.authorityManifestMirror, "publisher.authorityManifestMirror", errors);
  if (publisher.policies?.support !== "https://openlyuseful.org/support") errors.push("publisher support URL must be https://openlyuseful.org/support");
  if (publisher.policies?.security !== "https://openlyuseful.org/security") errors.push("publisher security URL must be https://openlyuseful.org/security");
  if (publisher.publication?.localGenerationAllowed !== true || publisher.publication?.localTestingAllowed !== true) {
    errors.push("publisher must allow local generation and testing");
  }
  if (publisher.artifactPolicy?.activation?.includes("ownership verification")) {
    errors.push("publisher activation must not introduce an ownership-verification gate");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publisher.lastUpdated ?? "")) errors.push("publisher.lastUpdated must use YYYY-MM-DD");
  const requiredGates = new Set(["namespace-verification", "provider-account-authentication", "provider-review"]);
  const actualGates = new Set(publisher.publication?.blockingRequirements ?? []);
  for (const gate of requiredGates) if (!actualGates.has(gate)) errors.push(`publisher publication gate is missing ${gate}`);
  for (const retiredGate of ["formation-active", "publisher-authorization"]) {
    if (actualGates.has(retiredGate)) errors.push(`publisher publication gate must not require ${retiredGate} while founder authorization is active`);
  }
}

function validateRepository(component, errors) {
  const current = component.repository?.current;
  const target = component.repository?.publicTarget;
  if (!current || !target) {
    errors.push(`${component.id} must define current and publicTarget repository provenance`);
    return;
  }
  if (current.url === null && current.relativePath === null && component.lifecycle !== "hold-legacy") {
    errors.push(`${component.id} current repository needs a URL or relative path`);
  }
  https(current.url, `${component.id}.repository.current.url`, errors, { nullable: true });
  relativePath(current.relativePath, `${component.id}.repository.current.relativePath`, errors, { nullable: true });
  https(target.url, `${component.id}.repository.publicTarget.url`, errors, { nullable: true });
  relativePath(target.relativePath, `${component.id}.repository.publicTarget.relativePath`, errors, { nullable: true });
  if (component.lifecycle !== "hold-legacy" && target.url === null) errors.push(`${component.id} needs a public repository target URL`);
}

function validateComponent(component, publisher, errors) {
  if (!component || typeof component !== "object" || Array.isArray(component)) return;
  const id = component.id ?? "<unknown>";
  if (!slug.test(id)) errors.push(`${id} has an invalid component id`);
  if (component.publisherId !== publisher.id) errors.push(`${id} publisherId must be ${publisher.id}`);
  if (component.lifecycle === "hold-legacy") {
    if (component.version !== null) errors.push(`${id} hold-legacy version must be null until adopted`);
  } else if (!semver.test(component.version ?? "")) errors.push(`${id} version must be strict semver`);
  if (typeof component.license !== "string" || !component.license) errors.push(`${id} must declare a license`);
  validateRepository(component, errors);
  for (const key of ["privacy", "terms", "security", "support"]) {
    https(component.policyUrls?.[key], `${id}.policyUrls.${key}`, errors);
    if (component.policyUrls?.[key] !== publisher.policies?.[key]) errors.push(`${id} policy URL ${key} must match the publisher record`);
  }
  if (!Array.isArray(component.skills)) errors.push(`${id}.skills must be an array`);
  for (const skill of component.skills ?? []) {
    if (!slug.test(skill.name ?? "")) errors.push(`${id} has invalid skill name ${skill.name ?? "<missing>"}`);
    relativePath(skill.sourcePath, `${id}.${skill.name}.sourcePath`, errors);
    for (const provider of ["portable", "openai", "claude"]) {
      if (!new Set(["ready", "planned", "hold", "not-applicable"]).has(skill.providers?.[provider])) {
        errors.push(`${id}.${skill.name} has invalid ${provider} provider state`);
      }
    }
  }
  if (component.mcp !== null) {
    if (!mcpName.test(component.mcp?.registryName ?? "")) errors.push(`${id} has invalid MCP Registry name`);
    if (!component.mcp.registryName.startsWith(`${publisher.namespaces.openSourceMcp}/`)) errors.push(`${id} MCP name must use ${publisher.namespaces.openSourceMcp}`);
    if (!component.mcp.packageName.startsWith(`${publisher.namespaces.npm}/`)) errors.push(`${id} MCP package must use ${publisher.namespaces.npm}`);
    if (!semver.test(component.mcp.version ?? "")) errors.push(`${id} MCP version must be strict semver`);
    relativePath(component.mcp.packagePath, `${id}.mcp.packagePath`, errors);
    relativePath(component.mcp.serverRecordPath, `${id}.mcp.serverRecordPath`, errors);
    if (!component.mcp.serverRecordPath.match(/^mcp-registry\/.+\/server\.json$/)) errors.push(`${id} MCP server record path is invalid`);
    if (component.mcp.transport !== "stdio") errors.push(`${id} MCP transport must be stdio`);
  }
  const states = component.states ?? {};
  for (const state of ["packageRegistry", "mcpRegistry", "openaiMarketplace", "claudeMarketplace"]) {
    if (!externalStates.has(states[state])) errors.push(`${id}.states.${state} is invalid`);
    if (!publisher.publication.externalPublicationAllowed && states[state] === "published") {
      errors.push(`${id}.states.${state} cannot be published while external publication is disabled`);
    }
  }
  if (component.mcp === null && states.mcpRegistry !== "not-applicable") errors.push(`${id} without MCP must mark mcpRegistry not-applicable`);
  if (component.lifecycle === "hold-legacy" && (states.hostInstall !== "hold" || states.local !== "hold")) errors.push(`${id} legacy hold must remain held locally and for host install`);
  if (id === "runglance") {
    if (component.ownership?.model !== "founder-personal") errors.push("runglance must preserve founder-personal ownership");
    if (component.ownership?.assignmentRequired !== false) errors.push("runglance must not require an assignment or transfer");
    if (component.ownership?.plannedCompanyRole !== "publisher-operator-licensee") errors.push("runglance planned company role must be publisher-operator-licensee");
  }
}

function uniquenessErrors(components, errors) {
  const seen = new Map();
  function unique(kind, value, component) {
    if (value === null || value === undefined) return;
    const key = `${kind}:${value}`;
    if (seen.has(key)) errors.push(`${kind} ${value} is duplicated by ${seen.get(key)} and ${component}`);
    else seen.set(key, component);
  }
  for (const component of components) {
    unique("component id", component.id, component.id);
    for (const skill of component.skills ?? []) unique("skill name", skill.name, component.id);
    unique("MCP Registry name", component.mcp?.registryName, component.id);
    unique("npm package", component.mcp?.packageName, component.id);
  }
}

export function loadControlData(root = controlRoot) {
  const errors = [];
  const publisherFile = join(root, "publisher", "publisher.json");
  const componentDirectory = join(root, "components");
  const publisher = readJson(publisherFile, errors);
  const componentFiles = existsSync(componentDirectory)
    ? readdirSync(componentDirectory).filter((name) => name.endsWith(".json")).sort()
    : [];
  if (componentFiles.length === 0) errors.push("components directory has no JSON records");
  const components = componentFiles.map((name) => readJson(join(componentDirectory, name), errors)).filter(Boolean);
  validatePublisher(publisher, errors);
  if (publisher) for (const component of components) validateComponent(component, publisher, errors);
  uniquenessErrors(components, errors);
  const expectedIds = new Set(["auto-status-checker", "conductor-swarm", "linear-project", "operations-pulse", "project-status", "runglance", "skill-feedback-engine"]);
  const actualIds = new Set(components.map((component) => component.id));
  for (const id of expectedIds) if (!actualIds.has(id)) errors.push(`component catalog is missing ${id}`);
  for (const id of actualIds) if (!expectedIds.has(id)) errors.push(`component catalog has unexpected ${id}`);
  return { valid: errors.length === 0, errors: [...new Set(errors)], publisher, components };
}

export function publicPublisherProjection(publisher) {
  return {
    schemaVersion: 1,
    id: publisher.id,
    displayName: publisher.displayName,
    authorityManifest: publisher.authorityManifest,
    legal: publisher.legal,
    domains: publisher.domains,
    organization: publisher.organization,
    namespaces: publisher.namespaces,
    contacts: publisher.contacts,
    policies: publisher.policies,
    policyMirrors: publisher.policyMirrors,
    authorityManifestMirror: publisher.authorityManifestMirror,
    publication: publisher.publication,
    artifactPolicy: publisher.artifactPolicy,
    lastUpdated: publisher.lastUpdated,
  };
}

function contains(actual, expected) {
  if (Array.isArray(expected)) return Array.isArray(actual) && stableJson(actual) === stableJson(expected);
  if (expected && typeof expected === "object") {
    return actual && typeof actual === "object" && !Array.isArray(actual)
      && Object.entries(expected).every(([key, value]) => contains(actual[key], value));
  }
  return actual === expected;
}

export function validateSiteProjection(projection, publisher) {
  const expected = publicPublisherProjection(publisher);
  const errors = stableJson(projection) === stableJson(expected)
    ? []
    : ["site publisher projection differs from the canonical generated projection"];
  return { valid: errors.length === 0, errors, expected };
}

function providerPlan(provider, data) {
  return {
    schemaVersion: 1,
    provider,
    mode: "plan-only",
    publisher: data.publisher.displayName,
    legalStatus: data.publisher.legal.status,
    externalPublicationAllowed: data.publisher.publication.externalPublicationAllowed,
    components: data.components
      .filter((component) => component.skills.length > 0)
      .map((component) => ({
        id: component.id,
        displayName: component.displayName,
        version: component.version,
        repository: component.repository.publicTarget,
        marketplaceState: component.states[`${provider}Marketplace`],
        skills: component.skills.map((skill) => ({
          name: skill.name,
          sourcePath: skill.sourcePath,
          readiness: skill.providers[provider],
        })),
      })),
    actions: [],
  };
}

function mcpPlan(data) {
  return {
    schemaVersion: 1,
    provider: "official-mcp-registry",
    preview: true,
    mode: "plan-only",
    namespace: data.publisher.namespaces.openSourceMcp,
    externalPublicationAllowed: data.publisher.publication.externalPublicationAllowed,
    servers: data.components.filter((component) => component.mcp !== null).map((component) => ({
      component: component.id,
      version: component.mcp.version,
      registryName: component.mcp.registryName,
      packageName: component.mcp.packageName,
      packagePath: component.mcp.packagePath,
      serverRecordPath: component.mcp.serverRecordPath,
      transport: component.mcp.transport,
      packageRegistryState: component.states.packageRegistry,
      mcpRegistryState: component.states.mcpRegistry,
      identityInvariant: "server.json.name === package.json.mcpName === component.mcp.registryName",
    })),
    actions: [],
  };
}

function hostPlan(data) {
  return {
    schemaVersion: 1,
    mode: "plan-only",
    mutatesHostConfiguration: false,
    discoveryRoots: ["~/.agents/skills", "~/.codex/skills", "~/.claude/skills"],
    components: data.components.flatMap((component) => component.skills.map((skill) => ({
      component: component.id,
      skill: skill.name,
      sourceRepository: component.repository.current,
      sourcePath: skill.sourcePath,
      state: component.states.hostInstall,
      proposedTargets: component.states.hostInstall === "plan-only"
        ? [
            `~/.agents/skills/${skill.name}`,
            `~/.codex/skills/${skill.name}`,
            `~/.claude/skills/${skill.name}`,
          ]
        : [],
    }))),
    actions: [],
  };
}

function blockers(component, publisher) {
  const values = [];
  if (publisher.publication.authorization !== "granted") values.push("authorization");
  if (!publisher.publication.externalPublicationAllowed) values.push("external-publication");
  if (component.repository.publicTarget.state === "planned") values.push("public-repository");
  if (component.lifecycle === "hold-legacy") values.push("legacy-hold");
  return values;
}

function readiness(data) {
  return {
    schemaVersion: 1,
    generatedFrom: ["publisher/publisher.json", "components/*.json"],
    publisher: {
      displayName: data.publisher.displayName,
      plannedLegalName: data.publisher.legal.plannedName,
      legalStatus: data.publisher.legal.status,
      externalPublicationAllowed: data.publisher.publication.externalPublicationAllowed,
    },
    components: data.components.map((component) => ({
      id: component.id,
      displayName: component.displayName,
      version: component.version,
      source: component.states.source,
      local: component.states.local,
      openai: component.states.openaiMarketplace,
      claude: component.states.claudeMarketplace,
      packageRegistry: component.states.packageRegistry,
      mcpRegistry: component.states.mcpRegistry,
      hostInstall: component.states.hostInstall,
      externalReady: blockers(component, data.publisher).length === 0,
      blockers: blockers(component, data.publisher),
    })),
  };
}

function cell(value) {
  if (value === null || value === undefined) return "—";
  return String(value).replaceAll("|", "\\|");
}

function readinessMarkdown(matrix) {
  const lines = [
    "# Registration readiness",
    "",
    "> Generated from `publisher/publisher.json` and `components/*.json`. Do not edit directly.",
    "",
    `Publisher: **${matrix.publisher.displayName}** · planned legal name: **${matrix.publisher.plannedLegalName}** · legal status: **${matrix.publisher.legalStatus}**`,
    "",
    matrix.publisher.externalPublicationAllowed
      ? "External publication is founder-authorized while LLC formation remains pending. Provider authentication, namespace verification, and review remain independent requirements."
      : "External publication is disabled by the canonical publisher record. Local generation and testing are allowed.",
    "",
    "| Component | Version | Source | Local | OpenAI | Claude | Package registry | MCP registry | Host install | Blockers |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const component of matrix.components) {
    lines.push(`| ${cell(component.displayName)} | ${cell(component.version)} | ${cell(component.source)} | ${cell(component.local)} | ${cell(component.openai)} | ${cell(component.claude)} | ${cell(component.packageRegistry)} | ${cell(component.mcpRegistry)} | ${cell(component.hostInstall)} | ${cell(component.blockers.join(", ") || "none")} |`);
  }
  return `${lines.join("\n")}\n`;
}

export function buildOutputs(data) {
  if (!data.valid) throw new Error(data.errors.join("\n"));
  const matrix = readiness(data);
  return new Map([
    ["publisher-manifest.json", stableJson(publicPublisherProjection(data.publisher))],
    ["openai-plan.json", stableJson(providerPlan("openai", data))],
    ["claude-plan.json", stableJson(providerPlan("claude", data))],
    ["mcp-registry-plan.json", stableJson(mcpPlan(data))],
    ["host-install-plan.json", stableJson(hostPlan(data))],
    ["registration-readiness.json", stableJson(matrix)],
    ["REGISTRATION_READINESS.md", readinessMarkdown(matrix)],
  ]);
}

export function generatedDrift(outputs, root = generatedRoot) {
  const errors = [];
  for (const [name, expected] of outputs) {
    const path = join(root, name);
    if (!existsSync(path)) errors.push(`generated/${name} is missing`);
    else if (readFileSync(path, "utf8") !== expected) errors.push(`generated/${name} differs from canonical inputs`);
  }
  const expectedNames = new Set(outputs.keys());
  if (existsSync(root)) {
    for (const name of readdirSync(root).filter((entry) => !entry.endsWith(".tmp"))) {
      if (!expectedNames.has(name)) errors.push(`generated/${name} is not owned by the generator`);
    }
  }
  return errors;
}

export function loadSiteProjection(path) {
  const errors = [];
  const projection = readJson(resolve(path), errors);
  return { projection, errors };
}
