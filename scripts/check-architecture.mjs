import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".vue"]);
const KNOWN_INTERACTION_SERVICE_EDGES = new Set([
  "src/interaction/SpeechInteraction.ts -> src/services/asr/ASRManager.ts",
  "src/interaction/SpeechInteraction.ts -> src/services/asr/ASRProvider.ts",
  "src/interaction/WakeWordSessionCoordinator.ts -> src/services/asr/ASRProvider.ts",
  "src/interaction/WakeWordSessionCoordinator.ts -> src/services/vad/encodePcmWav.ts",
  "src/interaction/WakeWordSessionCoordinator.ts -> src/services/wake-word/WakeWordCommandGate.ts",
  "src/interaction/WakeWordSessionCoordinator.ts -> src/services/wake-word/WakeAcknowledgement.ts",
]);

function normalizeSourcePath(value) {
  return value.replaceAll("\\", "/").replace(/^\.\//, "");
}

function layerOf(filePath) {
  if (filePath === "src/App.vue" || filePath === "src/main.ts") return "composition";
  const match = filePath.match(/^src\/([^/]+)\//);
  return match?.[1] ?? "other";
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function importedSpecifiers(source) {
  const result = [];
  const staticImport = /^\s*(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']/gm;
  const dynamicImport = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of source.matchAll(staticImport)) result.push(match[1]);
  for (const match of source.matchAll(dynamicImport)) result.push(match[1]);
  return result;
}

function resolveLocalImport(from, specifier, sourcePaths) {
  if (!specifier.startsWith(".")) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  const candidates = [base, ...[...SOURCE_EXTENSIONS].map((extension) => base + extension),
    ...[...SOURCE_EXTENSIONS].map((extension) => path.posix.join(base, "index" + extension))];
  return candidates.find((candidate) => sourcePaths.has(candidate)) ?? null;
}

/**
 * Enforces the architecture boundaries that are already true today.
 * Known interaction -> service edges are explicit migration exceptions, not
 * general permission for interaction code to depend on arbitrary services.
 */
export function checkArchitecture(sourceFiles) {
  const files = new Map(Object.entries(sourceFiles).map(([key, value]) => [normalizeSourcePath(key), value]));
  const sourcePaths = new Set(files.keys());
  const violations = [];

  for (const [filePath, rawSource] of files) {
    if (!filePath.startsWith("src/")) continue;
    const layer = layerOf(filePath);
    const source = stripComments(rawSource);

    if (layer === "core") {
      const browserGlobalAccess = /\b(?:window|document|navigator|indexedDB|localStorage|sessionStorage)\b\s*(?:\.|\[)/;
      if (browserGlobalAccess.test(source)) {
        violations.push(`${filePath}: core must not access browser runtime globals`);
      }
    }

    for (const specifier of importedSpecifiers(source)) {
      const target = resolveLocalImport(filePath, specifier, sourcePaths);
      if (target) {
        const targetLayer = layerOf(target);
        if (layer === "core" && targetLayer !== "core") {
          violations.push(`${filePath} -> ${target}: core may depend only on core`);
        }
        if (layer === "services" && ["terminal", "adapters", "composition"].includes(targetLayer)) {
          violations.push(`${filePath} -> ${target}: services must not depend on terminal, adapters, or composition`);
        }
        if (layer === "interaction" && ["terminal", "adapters", "composition"].includes(targetLayer)) {
          violations.push(`${filePath} -> ${target}: interaction must not depend on terminal, adapters, or composition`);
        }
        if (layer === "interaction" && targetLayer === "services"
          && !KNOWN_INTERACTION_SERVICE_EDGES.has(`${filePath} -> ${target}`)) {
          violations.push(`${filePath} -> ${target}: new interaction -> services dependency; use a core/interaction port or explicitly review the migration exception`);
        }
        if (layer === "terminal" && ["adapters", "composition"].includes(targetLayer)) {
          violations.push(`${filePath} -> ${target}: terminal implementations must not depend on backend adapters or the app composition root`);
        }
        if (layer === "adapters" && !["adapters", "core"].includes(targetLayer)) {
          violations.push(`${filePath} -> ${target}: backend adapters may depend only on core contracts and their own adapter implementation`);
        }
      }

      if (specifier === "@nestor-home/satellite" && layer !== "adapters") {
        violations.push(`${filePath}: Nestor SDK may be imported only inside its adapter boundary`);
      }
    }
  }

  return violations;
}

export function collectSourceFiles(root = process.cwd()) {
  const sourceRoot = path.join(root, "src");
  const files = {};

  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(absolutePath);
      } else if (SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
        const relativePath = path.relative(root, absolutePath).split(path.sep).join("/");
        files[relativePath] = fs.readFileSync(absolutePath, "utf8");
      }
    }
  }

  visit(sourceRoot);
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const violations = checkArchitecture(collectSourceFiles());
  if (violations.length > 0) {
    console.error("Architecture boundary check failed:");
    for (const violation of violations) console.error(` - ${violation}`);
    process.exitCode = 1;
  } else {
    console.log("Architecture boundary check passed.");
    console.log("Enforced: core isolation, inward dependency direction, adapter isolation, and reviewed interaction migration exceptions.");
  }
}
