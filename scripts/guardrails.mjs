#!/usr/bin/env node
/**
 * Deterministic architectural & security guardrails for the lsm-comms monorepo.
 *
 * Usage:
 *   node scripts/guardrails.mjs                                 # Inspect all repo files
 *   node scripts/guardrails.mjs --staged                        # Inspect only staged files (fast pre-commit)
 *   node scripts/guardrails.mjs --update-baseline               # Tighten-only ratchet update (shrink/remove only)
 *   node scripts/guardrails.mjs --update-baseline --allow-raise # Human-approved baseline raise/add
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE_REL_PATH = "scripts/guardrails-baseline.json";
const BASELINE_ABS_PATH = path.join(REPO_ROOT, BASELINE_REL_PATH);
const SELF_REL_PATH = "scripts/guardrails.mjs";
const DEFAULT_MAX_LINES = 600;
const DEFAULT_MAX_TEST_LINES = 650;
const MAX_SECRET_SCAN_BYTES = 1024 * 1024;

const CODE_EXT_RE = /\.(?:ts|tsx|js|mjs|cjs)$/;
const TS_EXT_RE = /\.(?:ts|tsx)$/;
const PY_EXT_RE = /\.py$/;
const SIZE_EXT_RE = /\.(?:ts|tsx|py)$/;
const JS_TEST_FILE_RE =
  /^(?:(?:apps|packages)\/[^/]+\/tests|scripts\/tests)\/(?:.+\/)?[^/]+\.test\.(?:ts|tsx|js|mjs|cjs)$/;
const PY_TEST_FILE_RE = /^(?:apps|packages|scripts)\/(?:.+\/)?test_[^/]+\.py$/;
const IGNORED_DIR_RE = /(?:^|\/)(?:node_modules|dist|dist-electron|build|android|ios|\.expo)\//;
const VENDORED_ASSET_RE = /^apps\/web\/public\/(?:mediapipe|rnnoise|worklets)\/|\.min\.(?:js|css)$/;
const FIXTURE_RE = /(?:^|\/)(?:fixtures|__fixtures__)\//;
const LOCKFILE_RE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|[^/]+\.lock)$/;
const BINARY_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|eot|pdf|zip|tar|gz|tgz|7z|mp3|mp4|webm|wav|ogg|m4a|wasm|onnx|bin|apk|aab|dmg|exe|so|dylib|dll|node)$/i;

// --- Gate 1: Zero-Suppression ---
const SUPPRESSION_RE = /\b(?:biome-ignore|eslint-disable)\b|@ts-(?:ignore|expect-error|nocheck)\b/g;
const EXPLICIT_ANY_RE = /:\s*any\b|\bas\s+any\b/g;
const PY_SUPPRESSION_RE = /#\s*(?:type\s*:\s*ignore|pyright\s*:\s*ignore|(?:ruff\s*:\s*)?noqa)\b/gi;

// --- Gate 2: Module Boundaries ---
const SHARED_FORBIDDEN_PACKAGES = [
  "react",
  "react-dom",
  "react-native",
  "electron",
  "fastify",
  "drizzle-orm",
  "livekit-server-sdk",
  "socket.io",
  "@lsm/api",
  "@lsm/web",
  "@lsm/desktop",
  "@lsm/ai-agent",
  "@lsm/mock-ai-agent",
  "lsm-comms-mobile",
];
const CLIENT_FORBIDDEN_PACKAGES = ["@lsm/api", "@lsm/ai-agent"];
const MOBILE_EXTRA_FORBIDDEN_PACKAGES = ["react-dom", "electron", "@lsm/web"];
const API_FORBIDDEN_PACKAGES = [
  "react",
  "react-dom",
  "react-native",
  "electron",
  "@lsm/web",
  "@lsm/desktop",
  "@lsm/mobile",
  "lsm-comms-mobile",
];

// --- Gate 3: Contract Single-Source-of-Truth ---
const SHARED_CONTRACT_RE =
  /\bexport\s+(?:declare\s+)?(?:interface|type)\s+(ChatMessageDTO|MeetingDTO|ConversationDTO|ConversationSummaryDTO|MeetingSummary|VideoStreamPresetId)\b/g;
const AUTH_TOKEN_CONTRACT_RE =
  /\bexport\s+(?:declare\s+)?(?:interface|type)\s+(UserTokenPayload|GuestTokenPayload|ConnectorTokenPayload)\b/g;
const AUTH_TOKEN_CANONICAL_PATH = "apps/api/src/services/auth.ts";

// --- Gate 4: Secret & Hygiene ---
const ALLOWED_ENV_RE = /(?:^|\/)\.env\.(?:example|sample|template)$/;
const FORBIDDEN_ENV_RE = /(?:^|\/)\.env(?:\.[^/]+)?$/;
const FORBIDDEN_TMP_RE = /^(?:tmp|tmp-e2e-artifacts)(?:\/|$)|(?:^|\/)tmp-e2e-artifacts(?:\/|$)/;
const FORBIDDEN_KEY_EXT_RE = /\.(?:pem|key)$/i;
const FORBIDDEN_SSH_FILE_RE = /(?:^|\/)(?:id_rsa|id_ed25519)(?:\.(?:pem|key))?$/;

const SECRET_RULES = [
  {
    name: "private key block",
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    name: "OpenAI/Anthropic API key",
    pattern: /\bsk-(?:proj|ant)-[A-Za-z0-9_-]{16,}\b/,
  },
  {
    name: "GitHub personal access token",
    pattern: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  {
    name: "AWS access key ID",
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: "Slack token",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    name: "hardcoded private SSH key path",
    pattern:
      /(?:~|\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+|\/root)\/\.ssh\/(?!authorized_keys\b|known_hosts\b|config\b|example(?:[._-]|$)|sample(?:[._-]|$))[A-Za-z0-9._-]+/,
  },
];

const REGEX_PRECEDING_KEYWORDS = new Set([
  "return",
  "throw",
  "case",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "await",
  "yield",
  "new",
  "else",
  "do",
]);

// Note: `<` and `>` are intentionally excluded so TSX closing/opening tag delimiters
// (e.g. `</div>`, `<span>/path</span>`) never arm regex scanning; `=>` is handled explicitly.
const REGEX_PRECEDING_PUNCT = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "=",
  "?",
  "!",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
]);

/**
 * Normalize paths to POSIX forward slashes and strip leading "./".
 */
export function normalizeRelPath(filePath) {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * Count logical lines in a text file (matching wc -l / editors).
 */
export function countLines(text) {
  if (text.length === 0) return 0;
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  return normalized.endsWith("\n") ? lines.length - 1 : lines.length;
}

/**
 * Convert a character offset in text into a 1-based line number.
 */
function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
}

function isIdentStart(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch) {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

/**
 * Single-pass JS/TS scanner that:
 *  1. Produces `codeOnly`: comments and string/template text replaced with spaces (preserving `\n`),
 *     while keeping `${...}` expressions intact.
 *  2. Extracts static `import`/`export ... from`, dynamic `import(...)`, and `require(...)`
 *     specifiers with their 1-based line numbers (ignoring comments and non-import strings).
 */
export function scanJsTs(source) {
  const len = source.length;
  const codeChars = new Array(len);
  const imports = [];

  let i = 0;
  let line = 1;
  let prevToken = "";
  let prevPrevToken = "";
  let prevPrevPrevToken = "";
  let inImportOrExport = false;
  let isTypeOnlyImport = false;
  let canStartRegex = true;

  // Stack of template expression brace depths; non-empty means we are inside `${...}`.
  const templateBraceStack = [];

  function pushToken(tok, isRegexFriendly) {
    prevPrevPrevToken = prevPrevToken;
    prevPrevToken = prevToken;
    prevToken = tok;
    canStartRegex = isRegexFriendly;
  }

  function recordStringImport(spec, specLine) {
    if (!spec) return;
    if (prevToken === "import" && prevPrevToken !== ".") {
      imports.push({ specifier: spec, line: specLine, kind: "static", typeOnly: false });
      inImportOrExport = false;
      isTypeOnlyImport = false;
      return;
    }
    if (prevToken === "from" && prevPrevToken !== "." && inImportOrExport) {
      imports.push({
        specifier: spec,
        line: specLine,
        kind: "static",
        typeOnly: isTypeOnlyImport,
      });
      inImportOrExport = false;
      isTypeOnlyImport = false;
      return;
    }
    if (
      prevToken === "(" &&
      (prevPrevToken === "import" || prevPrevToken === "require") &&
      prevPrevPrevToken !== "."
    ) {
      imports.push({
        specifier: spec,
        line: specLine,
        kind: prevPrevToken === "require" ? "require" : "dynamic",
        typeOnly: prevPrevToken === "import" && prevPrevPrevToken === "typeof",
      });
    }
  }

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      codeChars[i] = ch;
      if (ch === "\n") {
        line += 1;
      }
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === "/" && next === "/") {
      codeChars[i] = " ";
      codeChars[i + 1] = " ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        codeChars[i] = " ";
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      codeChars[i] = " ";
      codeChars[i + 1] = " ";
      i += 2;
      while (i < len) {
        if (source[i] === "*" && i + 1 < len && source[i + 1] === "/") {
          codeChars[i] = " ";
          codeChars[i + 1] = " ";
          i += 2;
          break;
        }
        if (source[i] === "\n") {
          codeChars[i] = "\n";
          line += 1;
        } else {
          codeChars[i] = " ";
        }
        i += 1;
      }
      continue;
    }

    // Regex literal (never spans an unescaped newline)
    if (ch === "/" && canStartRegex) {
      const endRe = skipRegexLiteral(source, i);
      if (endRe !== -1) {
        for (let k = i; k < endRe; k += 1) {
          codeChars[k] = " ";
        }
        i = endRe;
        pushToken("<regex>", false);
        continue;
      }
    }

    // Single- or double-quoted string (cannot span unescaped newline in JS/TS)
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      codeChars[i] = quote;
      i += 1;
      let value = "";
      let closed = false;
      while (i < len && source[i] !== "\n") {
        const sc = source[i];
        if (sc === "\\" && i + 1 < len) {
          codeChars[i] = " ";
          if (source[i + 1] === "\n") {
            codeChars[i + 1] = "\n";
            line += 1;
          } else {
            codeChars[i + 1] = " ";
            value += source[i + 1];
          }
          i += 2;
          continue;
        }
        if (sc === quote) {
          codeChars[i] = quote;
          i += 1;
          closed = true;
          break;
        }
        codeChars[i] = " ";
        value += sc;
        i += 1;
      }
      if (closed) {
        recordStringImport(value, startLine);
      }
      pushToken("<string>", false);
      continue;
    }

    // Template literal start
    if (ch === "`") {
      const startLine = line;
      codeChars[i] = "`";
      i += 1;
      let value = "";
      let hasExpr = false;
      while (i < len) {
        const tc = source[i];
        if (tc === "\\" && i + 1 < len) {
          codeChars[i] = " ";
          if (source[i + 1] === "\n") {
            codeChars[i + 1] = "\n";
            line += 1;
          } else {
            codeChars[i + 1] = " ";
            value += source[i + 1];
          }
          i += 2;
          continue;
        }
        if (tc === "$" && i + 1 < len && source[i + 1] === "{") {
          hasExpr = true;
          codeChars[i] = "$";
          codeChars[i + 1] = "{";
          i += 2;
          templateBraceStack.push(0);
          pushToken("${", true);
          break;
        }
        if (tc === "`") {
          codeChars[i] = "`";
          i += 1;
          if (!hasExpr) {
            recordStringImport(value, startLine);
          }
          pushToken("<template>", false);
          break;
        }
        if (tc === "\n") {
          codeChars[i] = "\n";
          line += 1;
        } else {
          codeChars[i] = " ";
          value += tc;
        }
        i += 1;
      }
      continue;
    }

    // Resume template literal after closing `}` of `${...}`
    if (ch === "}" && templateBraceStack.length > 0) {
      const depth = templateBraceStack[templateBraceStack.length - 1];
      if (depth === 0) {
        templateBraceStack.pop();
        codeChars[i] = "}";
        i += 1;
        while (i < len) {
          const tc = source[i];
          if (tc === "\\" && i + 1 < len) {
            codeChars[i] = " ";
            if (source[i + 1] === "\n") {
              codeChars[i + 1] = "\n";
              line += 1;
            } else {
              codeChars[i + 1] = " ";
            }
            i += 2;
            continue;
          }
          if (tc === "$" && i + 1 < len && source[i + 1] === "{") {
            codeChars[i] = "$";
            codeChars[i + 1] = "{";
            i += 2;
            templateBraceStack.push(0);
            pushToken("${", true);
            break;
          }
          if (tc === "`") {
            codeChars[i] = "`";
            i += 1;
            pushToken("<template>", false);
            break;
          }
          if (tc === "\n") {
            codeChars[i] = "\n";
            line += 1;
          } else {
            codeChars[i] = " ";
          }
          i += 1;
        }
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = depth - 1;
    } else if (ch === "{" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(source[i])) {
        codeChars[i] = source[i];
        i += 1;
      }
      const ident = source.slice(start, i);
      if ((ident === "import" || ident === "export") && prevToken !== ".") {
        inImportOrExport = true;
        isTypeOnlyImport = false;
      } else if (
        ident === "type" &&
        inImportOrExport &&
        (prevToken === "import" || prevToken === "export")
      ) {
        isTypeOnlyImport = true;
      }
      pushToken(ident, REGEX_PRECEDING_KEYWORDS.has(ident));
      continue;
    }

    // Number literal
    if (ch >= "0" && ch <= "9") {
      while (i < len && (isIdentPart(source[i]) || source[i] === ".")) {
        codeChars[i] = source[i];
        i += 1;
      }
      pushToken("<number>", false);
      continue;
    }

    // Punctuation / operators
    const isArrow = ch === ">" && i > 0 && source[i - 1] === "=";
    codeChars[i] = ch;
    i += 1;
    if (ch === ";" || ch === "=" || ch === "(" || ch === ")") {
      inImportOrExport = false;
      isTypeOnlyImport = false;
    }
    pushToken(ch, isArrow || REGEX_PRECEDING_PUNCT.has(ch));
  }

  return {
    codeOnly: codeChars.join(""),
    imports,
  };
}

function matchesPackage(specifier, pkg) {
  return specifier === pkg || specifier.startsWith(`${pkg}/`);
}

function matchesAppPath(specifier, resolved, appDir) {
  if (specifier === appDir || specifier.startsWith(`${appDir}/`)) {
    return true;
  }
  if (resolved !== null && (resolved === appDir || resolved.startsWith(`${appDir}/`))) {
    return true;
  }
  return false;
}

/**
 * Evaluate module boundary rules for one import/export/require specifier.
 */
function checkImportBoundary(relPath, specifier) {
  const isRelative = specifier.startsWith(".");
  const resolved = isRelative
    ? path.posix.normalize(path.posix.join(path.posix.dirname(relPath), specifier))
    : null;

  // 1. packages/shared/src/**
  if (relPath.startsWith("packages/shared/src/")) {
    for (const pkg of SHARED_FORBIDDEN_PACKAGES) {
      if (matchesPackage(specifier, pkg)) {
        return `packages/shared/src must not import "${specifier}" (must stay framework/app-agnostic).`;
      }
    }
    if (
      specifier.startsWith("apps/") ||
      (resolved !== null && (resolved === "apps" || resolved.startsWith("apps/")))
    ) {
      return `packages/shared/src must not import from apps/* ("${specifier}").`;
    }
    return null;
  }

  // 2. Client apps: apps/web/src/**, apps/desktop/src/**, apps/mobile/src/**
  if (/^apps\/(?:web|desktop|mobile)\/src\//.test(relPath)) {
    for (const pkg of CLIENT_FORBIDDEN_PACKAGES) {
      if (matchesPackage(specifier, pkg)) {
        return `Client app must not import server/agent package "${specifier}"; use @lsm/shared.`;
      }
    }
    if (
      matchesAppPath(specifier, resolved, "apps/api") ||
      matchesAppPath(specifier, resolved, "apps/ai-agent")
    ) {
      return `Client app must not import from apps/api or apps/ai-agent ("${specifier}").`;
    }
  }

  // 3. apps/mobile/src/** extra restrictions
  if (relPath.startsWith("apps/mobile/src/")) {
    for (const pkg of MOBILE_EXTRA_FORBIDDEN_PACKAGES) {
      if (matchesPackage(specifier, pkg)) {
        return `apps/mobile/src must not import "${specifier}".`;
      }
    }
    if (matchesAppPath(specifier, resolved, "apps/web")) {
      return `apps/mobile/src must not import from apps/web ("${specifier}"); share via @lsm/shared.`;
    }
    return null;
  }

  // 4. apps/api/src/**
  if (relPath.startsWith("apps/api/src/")) {
    for (const pkg of API_FORBIDDEN_PACKAGES) {
      if (matchesPackage(specifier, pkg)) {
        return `apps/api/src must not import client framework/app "${specifier}".`;
      }
    }
    if (
      matchesAppPath(specifier, resolved, "apps/web") ||
      matchesAppPath(specifier, resolved, "apps/desktop") ||
      matchesAppPath(specifier, resolved, "apps/mobile")
    ) {
      return `apps/api/src must not import from client apps ("${specifier}").`;
    }
    if (
      relPath.startsWith("apps/api/src/services/") &&
      matchesAppPath(specifier, resolved, "apps/api/src/routes")
    ) {
      return `apps/api/src/services must not import from apps/api/src/routes ("${specifier}"); move shared domain logic into services/.`;
    }
  }

  return null;
}

/**
 * Check Gate 4a (forbidden file paths).
 */
export function checkForbiddenPath(relPath) {
  const norm = normalizeRelPath(relPath);
  if (FORBIDDEN_ENV_RE.test(norm) && !ALLOWED_ENV_RE.test(norm)) {
    return {
      file: norm,
      line: 1,
      gate: "secret-hygiene",
      message: "Committing .env files is forbidden (only .env.example / .env.sample allowed).",
    };
  }
  if (FORBIDDEN_TMP_RE.test(norm)) {
    return {
      file: norm,
      line: 1,
      gate: "secret-hygiene",
      message: "Committing temporary artifacts under tmp/ or tmp-e2e-artifacts/ is forbidden.",
    };
  }
  if (FORBIDDEN_KEY_EXT_RE.test(norm)) {
    return {
      file: norm,
      line: 1,
      gate: "secret-hygiene",
      message: "Committing *.pem or *.key private key material is forbidden.",
    };
  }
  if (FORBIDDEN_SSH_FILE_RE.test(norm)) {
    return {
      file: norm,
      line: 1,
      gate: "secret-hygiene",
      message: "Committing SSH private key files (id_rsa / id_ed25519) is forbidden.",
    };
  }
  return null;
}

/**
 * Determine whether a file participates in the source file-size ratchet (Gate 5).
 */
export function isSizeRatchetTarget(relPath) {
  const norm = normalizeRelPath(relPath);
  if (!/^(?:apps|packages)\//.test(norm)) return false;
  if (!SIZE_EXT_RE.test(norm)) return false;
  if (/(?:^|\/)tests\//.test(norm) || PY_TEST_FILE_RE.test(norm)) return false;
  if (norm === "packages/shared/src/emoji-catalog.ts") return false;
  if (IGNORED_DIR_RE.test(norm)) return false;
  return true;
}

/**
 * Determine whether a file participates in Gate 6 (test-quality + test file-size ratchet).
 */
export function isTestQualityTarget(relPath) {
  const norm = normalizeRelPath(relPath);
  if (IGNORED_DIR_RE.test(norm) || FIXTURE_RE.test(norm)) return false;
  return JS_TEST_FILE_RE.test(norm) || PY_TEST_FILE_RE.test(norm);
}

/**
 * Determine whether a file participates in Gate 7 (UI anti-patterns in web TSX).
 */
export function isUiAntipatternTarget(relPath) {
  const norm = normalizeRelPath(relPath);
  if (IGNORED_DIR_RE.test(norm) || FIXTURE_RE.test(norm)) return false;
  return UI_TSX_RE.test(norm);
}

// --- Gate 6: Test Quality (anti-slop & test file-size ratchet) ---
const JS_SKIP_CALL_RE =
  /(?<![.\w$])(?:(?:test|it|describe)\s*\.\s*(?:skip|todo|only)|t\s*\.\s*(?:skip|todo))\s*\(/g;
const JS_TEST_CALL_RE = /(?<![.\w$])(test|it|describe)\s*\(/g;
const JS_TEST_OPT_SKIP_RE = /\b(skip|todo|only)\s*:\s*(?!false\b|0\b|null\b|undefined\b)/;
const JS_ASSERT_CALL_RE =
  /(?<![.\w$])(?:(?:t\s*\.\s*)?assert(?:\s*\.\s*[A-Za-z_$]\w*)?|expect|(?:assert|expect|verify)[A-Z]\w*)\s*\(/g;
const JS_EMPTY_CATCH_RE = /(?<![.\w$])catch\s*(?:\(\s*[^)]*\s*\))?\s*\{\s*;*\s*\}/g;

const PY_SKIP_DECORATOR_RE =
  /@\s*(?:unittest\s*\.\s*(?:skip|skipIf|skipUnless)|pytest\s*\.\s*mark\s*\.\s*(?:skip|skipif))\b/g;
const PY_SKIP_CALL_RE = /\bself\s*\.\s*skipTest\s*\(/g;
const PY_ASSERT_CALL_RE =
  /(?<![.\w])(?:self\s*\.\s*assert[A-Za-z0-9_]+|pytest\s*\.\s*raises|(?:assert|expect|verify)(?:_[a-z0-9_]+|[A-Z]\w*))\s*\(/g;
const PY_ASSERT_STMT_RE = /(?:^|[;\n])[ \t]*assert\b/g;
const PY_WORKER_IMPORT_RE =
  /^\s*(?:import|from)\s+(?!unittest\b|pytest\b|os\b|sys\b|json\b|time\b|math\b|io\b|re\b|pathlib\b|tempfile\b|subprocess\b|asyncio\b|base64\b|importlib\b|types\b|array\b|wave\b|select\b)[a-zA-Z_]\w*_worker\b/m;

const JS_PURE_EXPR_RE =
  /^(?:true|false|null|undefined|-?\d+(?:_\d+)*(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\$]|\\.)*`|[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)$/;
const JS_TRUTHY_LIT_RE =
  /^(?:true|[1-9]\d*(?:_\d+)*(?:\.\d+)?|0?\.[0-9]*[1-9][0-9]*|"(?:[^"\\]|\\.)+"|'(?:[^'\\]|\\.)+'|`(?:[^`\\$]|\\.)+`|\{\}|\[\])$/;
const PY_PURE_EXPR_RE =
  /^(?:True|False|None|-?\d+(?:_\d+)*(?:\.\d+)?|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)$/;
const PY_TRUTHY_LIT_RE =
  /^(?:True|[1-9]\d*(?:_\d+)*(?:\.\d+)?|"(?:[^"\\]|\\.)+"|'(?:[^'\\]|\\.)+')$/;
const BODY_TOKEN_RE =
  /"[^"]*"|'[^']*'|`[^`$]*`|[A-Za-z_$][\w$]*|\d+(?:_\d+)*(?:\.\d+)?|===|!==|==|!=|<=|>=|=>|\?\?|\?\.|&&|\|\||[{}()[\].,;:+\-*/<>?!&|=]/g;

const NEAR_DUP_MIN_LINES = 12;
const NEAR_DUP_MIN_TOKENS = 20;
const NEAR_DUP_THRESHOLD = 0.92;

// --- Gate 7: UI Anti-Patterns (apps/web/src/**/*.tsx) ---
const UI_TSX_RE = /^apps\/web\/src\/.+\.tsx$/;
const TW_ABSOLUTE_RE = /(?<![\w-])absolute(?![\w-])/;
const TW_INSET_ZERO_RE = /(?<![\w-])inset-0(?![\w.-])/;
const TW_POINTER_EVENTS_NONE_RE = /(?<![\w-])pointer-events-none(?![\w-])/;
const URI_SCHEME_PREFIX_RE = /[A-Za-z][A-Za-z0-9+.-]*:$/;
const OVERLAY_NEARBY_WINDOW_CHARS = 1600;

/**
 * Single-pass Python scanner that strips `#` comments and string contents while
 * preserving exact length, quotes, and newlines, plus collects string literals and comments.
 */
function scanPython(source) {
  const len = source.length;
  const codeChars = new Array(len);
  const strings = [];
  const comments = [];
  let i = 0;
  let line = 1;

  while (i < len) {
    const ch = source[i];
    if (ch === "#") {
      const start = i;
      const startLine = line;
      while (i < len && source[i] !== "\n") {
        codeChars[i] = " ";
        i += 1;
      }
      comments.push({ text: source.slice(start, i), line: startLine });
      continue;
    }

    let quoteStart = -1;
    if (ch === '"' || ch === "'") {
      quoteStart = i;
    } else if ((i === 0 || !isIdentPart(source[i - 1])) && /[rbufrBUF]/.test(ch)) {
      const next1 = i + 1 < len ? source[i + 1] : "";
      const next2 = i + 2 < len ? source[i + 2] : "";
      if (next1 === '"' || next1 === "'") {
        quoteStart = i + 1;
      } else if (/[rbufrBUF]/.test(next1) && (next2 === '"' || next2 === "'")) {
        quoteStart = i + 2;
      }
    }

    if (quoteStart !== -1) {
      for (let p = i; p < quoteStart; p += 1) {
        codeChars[p] = " ";
      }
      const quote = source[quoteStart];
      const isTriple =
        quoteStart + 2 < len &&
        source[quoteStart + 1] === quote &&
        source[quoteStart + 2] === quote;
      const delimLen = isTriple ? 3 : 1;
      const startLine = line;
      for (let d = 0; d < delimLen; d += 1) {
        codeChars[quoteStart + d] = quote;
      }
      i = quoteStart + delimLen;
      let value = "";
      while (i < len) {
        const sc = source[i];
        if (sc === "\\" && i + 1 < len) {
          codeChars[i] = " ";
          if (source[i + 1] === "\n") {
            codeChars[i + 1] = "\n";
            line += 1;
          } else {
            codeChars[i + 1] = " ";
            value += source[i + 1];
          }
          i += 2;
          continue;
        }
        if (
          sc === quote &&
          (!isTriple || (i + 2 < len && source[i + 1] === quote && source[i + 2] === quote))
        ) {
          for (let d = 0; d < delimLen; d += 1) {
            codeChars[i + d] = quote;
          }
          i += delimLen;
          break;
        }
        if (sc === "\n") {
          codeChars[i] = "\n";
          line += 1;
          if (!isTriple) {
            i += 1;
            break;
          }
        } else {
          codeChars[i] = " ";
          value += sc;
        }
        i += 1;
      }
      strings.push({ value, line: startLine });
      continue;
    }

    codeChars[i] = ch;
    if (ch === "\n") line += 1;
    i += 1;
  }

  return { codeOnly: codeChars.join(""), strings, comments };
}

function findMatchingBracket(code, openIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = openIdx; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelArgs(code, start, end) {
  const args = [];
  let depth = 0;
  let cur = start;
  for (let i = start; i < end; i += 1) {
    const ch = code[i];
    if (ch === "(" || ch === "{" || ch === "[") {
      depth += 1;
    } else if (ch === ")" || ch === "}" || ch === "]") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      args.push({ start: cur, end: i });
      cur = i + 1;
    }
  }
  if (code.slice(cur, end).trim().length > 0) {
    args.push({ start: cur, end });
  }
  return args;
}

/**
 * Normalize an expression slice from `src` using `codeOnly` quote/comment masks:
 * removes comments, preserves string literal contents verbatim, collapses whitespace.
 */
function normalizeExprForCompare(src, codeOnly, start, end) {
  let out = "";
  let i = start;
  let pendingSpace = false;

  while (i < end) {
    const c = codeOnly[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      pendingSpace = out.length > 0;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      if (pendingSpace && out.length > 0 && isIdentPart(out[out.length - 1])) {
        out += " ";
      }
      pendingSpace = false;
      const q = c;
      let j = i + 1;
      while (j < end && codeOnly[j] !== q) {
        j += 1;
      }
      if (j < end) j += 1;
      out += src.slice(i, j);
      i = j;
      continue;
    }
    if (pendingSpace && out.length > 0 && isIdentPart(out[out.length - 1]) && isIdentPart(c)) {
      out += " ";
    }
    pendingSpace = false;
    out += c;
    i += 1;
  }
  return out;
}

function extractStaticTitle(src, codeOnly, start, end) {
  const codeTrim = codeOnly.slice(start, end).trim();
  if (codeTrim.length < 2) return null;
  const first = codeTrim[0];
  const last = codeTrim[codeTrim.length - 1];
  if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
    const raw = src.slice(start, end).trim();
    return raw.slice(1, -1);
  }
  if (first === "`" && last === "`" && !codeTrim.includes("${")) {
    const raw = src.slice(start, end).trim();
    return raw.slice(1, -1);
  }
  return null;
}

function extractCodeStringLiterals(src, codeOnly) {
  const out = [];
  let i = 0;
  const len = codeOnly.length;
  while (i < len) {
    const c = codeOnly[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < len && codeOnly[j] !== c) {
        if (c === "`" && codeOnly[j] === "$" && codeOnly[j + 1] === "{") break;
        j += 1;
      }
      if (j < len && codeOnly[j] === c) {
        out.push(src.slice(i + 1, j));
        i = j + 1;
        continue;
      }
    }
    i += 1;
  }
  return out;
}

function tokenizeTestBody(bodyCode) {
  const tokens = [];
  for (const m of bodyCode.matchAll(BODY_TOKEN_RE)) {
    const t = m[0];
    const ch = t[0];
    tokens.push(ch === '"' || ch === "'" || ch === "`" ? "<str>" : t);
  }
  return tokens;
}

function buildTrigramMultiset(tokens) {
  const counts = new Map();
  for (let i = 0; i + 2 < tokens.length; i += 1) {
    const key = `${tokens[i]}\0${tokens[i + 1]}\0${tokens[i + 2]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function multisetJaccard(mapA, mapB) {
  let inter = 0;
  let union = 0;
  for (const [key, va] of mapA.entries()) {
    const vb = mapB.get(key) ?? 0;
    inter += Math.min(va, vb);
    union += Math.max(va, vb);
  }
  for (const [key, vb] of mapB.entries()) {
    if (!mapA.has(key)) {
      union += vb;
    }
  }
  return union === 0 ? 0 : inter / union;
}

function checkDuplicateAndCopyPasteBodies(norm, cases, violations, kindLabel) {
  const seenTitlesByScope = new Map();
  const fingerprints = [];

  for (const tc of cases) {
    if (tc.title !== null) {
      const scopeKey = tc.scopeKey ?? "";
      let seenInScope = seenTitlesByScope.get(scopeKey);
      if (seenInScope === undefined) {
        seenInScope = new Map();
        seenTitlesByScope.set(scopeKey, seenInScope);
      }
      const prevLine = seenInScope.get(tc.title);
      if (prevLine !== undefined) {
        const scopeNote = tc.scopeLabel ? ` in ${tc.scopeLabel}` : "";
        violations.push({
          file: norm,
          line: tc.line,
          gate: "test-quality",
          message: `Duplicate ${kindLabel} "${tc.title}"${scopeNote} (first defined at line ${prevLine}).`,
        });
      } else {
        seenInScope.set(tc.title, tc.line);
      }
    }

    if (tc.externalCallback || tc.bodyLines < NEAR_DUP_MIN_LINES) continue;
    const tokens = tokenizeTestBody(tc.bodyCode);
    if (tokens.length < NEAR_DUP_MIN_TOKENS) continue;

    const trigrams = buildTrigramMultiset(tokens);
    let bestMatch = null;
    for (const prev of fingerprints) {
      const sim = multisetJaccard(trigrams, prev.trigrams);
      if (sim >= NEAR_DUP_THRESHOLD && (bestMatch === null || sim > bestMatch.sim)) {
        bestMatch = { line: prev.line, sim };
      }
    }
    if (bestMatch !== null) {
      violations.push({
        file: norm,
        line: tc.line,
        gate: "test-quality",
        message: `Near-duplicate copy-paste test (${Math.round(bestMatch.sim * 100)}% similar to test at line ${bestMatch.line}); parameterize shared logic instead of duplicating test blocks.`,
      });
    }
    fingerprints.push({ line: tc.line, trigrams });
  }
}

function findTopLevelArrow(code, start, end) {
  let depth = 0;
  for (let i = start; i + 1 < end; i += 1) {
    const ch = code[i];
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") depth -= 1;
    else if (depth === 0 && ch === "=" && code[i + 1] === ">") {
      return i;
    }
  }
  return -1;
}

function extractJsCallbackBody(codeOnly, cbStart, cbEnd) {
  let p = cbStart;
  while (p < cbEnd && /\s/.test(codeOnly[p])) p += 1;
  if (p >= cbEnd) return { bodyStart: cbEnd, bodyEnd: cbEnd, externalCallback: false };

  const arrowIdx = findTopLevelArrow(codeOnly, p, cbEnd);
  if (arrowIdx !== -1) {
    let q = arrowIdx + 2;
    while (q < cbEnd && /\s/.test(codeOnly[q])) q += 1;
    if (q < cbEnd && codeOnly[q] === "{") {
      const closeBrace = findMatchingBracket(codeOnly, q, "{", "}");
      if (closeBrace !== -1 && closeBrace <= cbEnd) {
        return { bodyStart: q + 1, bodyEnd: closeBrace, externalCallback: false };
      }
    }
    return { bodyStart: q, bodyEnd: cbEnd, externalCallback: false };
  }

  const head = codeOnly.slice(p, cbEnd);
  if (/^(?:async\s+)?function\b/.test(head)) {
    const openParen = codeOnly.indexOf("(", p);
    if (openParen !== -1 && openParen < cbEnd) {
      const closeParen = findMatchingBracket(codeOnly, openParen, "(", ")");
      if (closeParen !== -1 && closeParen < cbEnd) {
        const openBrace = codeOnly.indexOf("{", closeParen + 1);
        if (openBrace !== -1 && openBrace < cbEnd) {
          const closeBrace = findMatchingBracket(codeOnly, openBrace, "{", "}");
          if (closeBrace !== -1 && closeBrace <= cbEnd) {
            return { bodyStart: openBrace + 1, bodyEnd: closeBrace, externalCallback: false };
          }
        }
      }
    }
  }

  return { bodyStart: cbStart, bodyEnd: cbEnd, externalCallback: true };
}

const JS_EXIST_TYPEOF_LHS_RE = /^typeof\s+[^&|]+(?:===|!==|==|!=)\s*(?:"\s*"|'\s*'|`\s*`)$/;
const JS_EXIST_TYPEOF_RHS_RE = /^(?:"\s*"|'\s*'|`\s*`)\s*(?:===|!==|==|!=)\s*typeof\s+[^&|]+$/;
const JS_EXIST_NULLISH_LHS_RE =
  /^[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\s*(?:!==|!=)\s*(?:undefined|null)$/;
const JS_EXIST_NULLISH_RHS_RE =
  /^(?:undefined|null)\s*(?:!==|!=)\s*[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*$/;
const JS_EXIST_BARE_IDENT_RE =
  /^(?:!!)?[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*(?:\s*&&\s*(?:!!)?[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*)*$/;
const JS_EXIST_BOOLEAN_RE = /^Boolean\(\s*[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\s*\)$/;
const PY_EXIST_IDENT_RE = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
const PY_EXIST_CALLABLE_RE = /^(?:callable|hasattr)\([^)]*\)$/;

function isJsExistenceOnlyAssertion(callee, arg0Code, arg1Code, chainAfter) {
  const c0 = arg0Code.trim();
  const c1 = arg1Code.trim();

  if (callee === "assert" || callee === "assert.ok" || callee === "t.assert.ok") {
    return (
      JS_EXIST_TYPEOF_LHS_RE.test(c0) ||
      JS_EXIST_TYPEOF_RHS_RE.test(c0) ||
      JS_EXIST_NULLISH_LHS_RE.test(c0) ||
      JS_EXIST_NULLISH_RHS_RE.test(c0) ||
      JS_EXIST_BARE_IDENT_RE.test(c0) ||
      JS_EXIST_BOOLEAN_RE.test(c0)
    );
  }

  if (/^(?:t\.)?assert\.(?:strictEqual|equal|notEqual|notStrictEqual)$/.test(callee)) {
    if (/^typeof\s+/.test(c0) || /^typeof\s+/.test(c1)) return true;
    if (
      /not(?:Strict)?Equal$/.test(callee) &&
      (c0 === "undefined" || c0 === "null" || c1 === "undefined" || c1 === "null")
    ) {
      return true;
    }
    return false;
  }

  if (callee === "expect" && chainAfter) {
    if (/^\s*\.\s*(?:toBeDefined|toBeTruthy)\s*\(/.test(chainAfter)) return true;
    if (/^\s*\.\s*not\s*\.\s*(?:toBeUndefined|toBeNull)\s*\(/.test(chainAfter)) return true;
    if (/^typeof\s+/.test(c0) && /^\s*\.\s*(?:toBe|toEqual|toStrictEqual)\s*\(/.test(chainAfter)) {
      return true;
    }
  }

  return false;
}

function checkJsAssertionTautology(
  norm,
  callee,
  arg0Norm,
  arg1Norm,
  chainAfter,
  src,
  codeOnly,
  chainStart,
  line,
  violations,
) {
  if (callee === "assert" || callee === "assert.ok" || callee === "t.assert.ok") {
    if (JS_TRUTHY_LIT_RE.test(arg0Norm)) {
      violations.push({
        file: norm,
        line,
        gate: "test-quality",
        message: `Tautological assertion "${callee}(${arg0Norm})" always passes.`,
      });
      return true;
    }
    const eqParts = arg0Norm.split(/===|==/);
    if (
      eqParts.length === 2 &&
      !arg0Norm.includes("&&") &&
      !arg0Norm.includes("||") &&
      eqParts[0] === eqParts[1] &&
      JS_PURE_EXPR_RE.test(eqParts[0])
    ) {
      violations.push({
        file: norm,
        line,
        gate: "test-quality",
        message: `Tautological self-comparison "${callee}(${arg0Norm})" always passes.`,
      });
      return true;
    }
    return false;
  }

  if (/^(?:t\.)?assert\.(?:strictEqual|equal|deepEqual|deepStrictEqual)$/.test(callee)) {
    if (arg0Norm.length > 0 && arg0Norm === arg1Norm && JS_PURE_EXPR_RE.test(arg0Norm)) {
      violations.push({
        file: norm,
        line,
        gate: "test-quality",
        message: `Tautological self-equality "${callee}(${arg0Norm}, ${arg1Norm})" always passes.`,
      });
      return true;
    }
    return false;
  }

  if (callee === "expect" && chainAfter) {
    const matcher = /^\s*\.\s*(toBe|toEqual|toStrictEqual|toBeTruthy|toBeFalsy)\s*\(/.exec(
      chainAfter,
    );
    if (!matcher) return false;
    const method = matcher[1];
    if (method === "toBeTruthy" && JS_TRUTHY_LIT_RE.test(arg0Norm)) {
      violations.push({
        file: norm,
        line,
        gate: "test-quality",
        message: `Tautological assertion "expect(${arg0Norm}).toBeTruthy()" always passes.`,
      });
      return true;
    }
    if (
      method === "toBeFalsy" &&
      (arg0Norm === "false" || arg0Norm === "0" || arg0Norm === "null")
    ) {
      violations.push({
        file: norm,
        line,
        gate: "test-quality",
        message: `Tautological assertion "expect(${arg0Norm}).toBeFalsy()" always passes.`,
      });
      return true;
    }
    if (method === "toBe" || method === "toEqual" || method === "toStrictEqual") {
      const mOpen = chainStart + matcher[0].length - 1;
      const mClose = findMatchingBracket(codeOnly, mOpen, "(", ")");
      if (mClose !== -1) {
        const expectedNorm = normalizeExprForCompare(src, codeOnly, mOpen + 1, mClose);
        if (arg0Norm.length > 0 && arg0Norm === expectedNorm && JS_PURE_EXPR_RE.test(arg0Norm)) {
          violations.push({
            file: norm,
            line,
            gate: "test-quality",
            message: `Tautological assertion "expect(${arg0Norm}).${method}(${expectedNorm})" always passes.`,
          });
          return true;
        }
      }
    }
  }

  return false;
}

function checkJsTestQuality(norm, source, scanned, violations) {
  const { codeOnly, imports } = scanned;

  // 6.1: Skipped / disabled tests (method form)
  for (const match of codeOnly.matchAll(JS_SKIP_CALL_RE)) {
    violations.push({
      file: norm,
      line: lineNumberAt(codeOnly, match.index ?? 0),
      gate: "test-quality",
      message: `Skipped/disabled/focused test call "${match[0].replace(/\s+/g, "")}" is forbidden.`,
    });
  }

  // 6.5: Subject-Under-Test (SUT) import requirement
  if (norm.startsWith("scripts/tests/")) {
    const hasScriptImport = imports.some(
      (imp) => !imp.typeOnly && /^\.\.\/(?!tests\/)/.test(imp.specifier),
    );
    const hasScriptLiteral =
      hasScriptImport ||
      extractCodeStringLiterals(source, codeOnly).some(
        (lit) =>
          /(?:^|\/)(?:\.\.\/|scripts\/)(?!tests\/)[A-Za-z0-9_.-]+\.(?:mjs|js|cjs|ts)$/.test(lit) ||
          /(?:^|\/)infra\/deploy\/[A-Za-z0-9_.-]+\.sh$/.test(lit),
      );
    if (!hasScriptLiteral) {
      violations.push({
        file: norm,
        line: 1,
        gate: "test-quality",
        message:
          "Script test file must import or reference at least one ../ script under test, not only local mocks.",
      });
    }
  } else {
    const hasSutImport = imports.some(
      (imp) =>
        !imp.typeOnly &&
        (imp.specifier.startsWith("@lsm/") ||
          (imp.specifier.startsWith(".") && /(?:^|\/)src\//.test(imp.specifier))),
    );
    if (!hasSutImport) {
      violations.push({
        file: norm,
        line: 1,
        gate: "test-quality",
        message:
          "Test file must import at least one production module (../src/* or @lsm/*), not only local mocks.",
      });
    }
  }

  // Extract test/it/describe calls
  const cases = [];
  const describeStack = [];
  let totalAsserts = 0;

  for (const match of codeOnly.matchAll(JS_TEST_CALL_RE)) {
    const idx = match.index ?? 0;
    const prefix = codeOnly.slice(Math.max(0, idx - 24), idx);
    if (/(?:\bfunction|\bconst|\blet|\bvar|\bclass)\s+$/.test(prefix)) continue;

    while (describeStack.length > 0 && describeStack[describeStack.length - 1].end <= idx) {
      describeStack.pop();
    }

    const kind = match[1];
    const openParen = idx + match[0].length - 1;
    const closeParen = findMatchingBracket(codeOnly, openParen, "(", ")");
    if (closeParen === -1) continue;

    const args = splitTopLevelArgs(codeOnly, openParen + 1, closeParen);
    const callLine = lineNumberAt(codeOnly, idx);

    // 6.1: Options object `{ skip: true }` / `{ todo: true }` / `{ only: true }`
    let flaggedDisabled = false;
    for (let ai = 1; ai < args.length; ai += 1) {
      const optCode = codeOnly.slice(args[ai].start, args[ai].end).trimStart();
      if (!optCode.startsWith("{")) continue;
      const optMatch = JS_TEST_OPT_SKIP_RE.exec(optCode);
      if (optMatch) {
        flaggedDisabled = true;
        violations.push({
          file: norm,
          line: lineNumberAt(codeOnly, args[ai].start + optMatch.index),
          gate: "test-quality",
          message: `Skipped/disabled/focused test option "{ ${optMatch[1]}: ... }" is forbidden.`,
        });
      }
    }

    const title = args[0] ? extractStaticTitle(source, codeOnly, args[0].start, args[0].end) : null;

    if (kind === "describe") {
      describeStack.push({
        end: closeParen,
        scopeId: title !== null ? `title:${title}` : `dyn:${idx}`,
        label: title !== null ? `describe("${title}")` : `describe(<dynamic>@${callLine})`,
      });
      continue;
    }

    const scopeKey = describeStack.map((d) => d.scopeId).join("\0");
    const scopeLabel = describeStack.map((d) => d.label).join(" > ");

    const lastArg = args.length >= 2 ? args[args.length - 1] : null;
    const lastIsOptions =
      lastArg !== null && codeOnly.slice(lastArg.start, lastArg.end).trimStart().startsWith("{");
    const cbArg = lastArg !== null && !lastIsOptions ? lastArg : null;

    if (cbArg === null) {
      cases.push({
        title,
        line: callLine,
        bodyCode: "",
        bodyLines: 0,
        externalCallback: false,
        scopeKey,
        scopeLabel,
      });
      if (!flaggedDisabled) {
        violations.push({
          file: norm,
          line: callLine,
          gate: "test-quality",
          message: `Test "${title ?? "<unnamed>"}" has no callback body (0 assertions).`,
        });
      }
      continue;
    }

    const { bodyStart, bodyEnd, externalCallback } = extractJsCallbackBody(
      codeOnly,
      cbArg.start,
      cbArg.end,
    );
    const bodyCode = codeOnly.slice(bodyStart, bodyEnd);
    const bodyLines = bodyCode.length === 0 ? 0 : bodyCode.split("\n").length;

    cases.push({
      title,
      line: callLine,
      bodyCode,
      bodyLines,
      externalCallback,
      scopeKey,
      scopeLabel,
    });
    if (externalCallback) continue;

    // 6.4: Swallowed errors (empty catch blocks inside test body)
    for (const cm of bodyCode.matchAll(JS_EMPTY_CATCH_RE)) {
      violations.push({
        file: norm,
        line: lineNumberAt(codeOnly, bodyStart + (cm.index ?? 0)),
        gate: "test-quality",
        message:
          "Empty catch block swallows errors inside test body; use assert.throws / assert.rejects instead.",
      });
    }

    // 6.2 & 6.3: Assertion counting, tautologies & existence-only checks
    const assertMatches = [...bodyCode.matchAll(JS_ASSERT_CALL_RE)];
    totalAsserts += assertMatches.length;

    if (assertMatches.length === 0) {
      violations.push({
        file: norm,
        line: callLine,
        gate: "test-quality",
        message: `Test "${title ?? "<unnamed>"}" has 0 assertions.`,
      });
      continue;
    }

    let substantiveCount = 0;
    for (const am of assertMatches) {
      const aOffset = bodyStart + (am.index ?? 0);
      const aLine = lineNumberAt(codeOnly, aOffset);
      const callee = am[0].slice(0, -1).replace(/\s+/g, "");
      const aOpen = aOffset + am[0].length - 1;
      const aClose = findMatchingBracket(codeOnly, aOpen, "(", ")");
      if (aClose === -1) {
        substantiveCount += 1;
        continue;
      }

      const aArgs = splitTopLevelArgs(codeOnly, aOpen + 1, aClose);
      const a0Code = aArgs[0] ? codeOnly.slice(aArgs[0].start, aArgs[0].end) : "";
      const a1Code = aArgs[1] ? codeOnly.slice(aArgs[1].start, aArgs[1].end) : "";
      const a0Norm = aArgs[0]
        ? normalizeExprForCompare(source, codeOnly, aArgs[0].start, aArgs[0].end)
        : "";
      const a1Norm = aArgs[1]
        ? normalizeExprForCompare(source, codeOnly, aArgs[1].start, aArgs[1].end)
        : "";
      const chainStart = aClose + 1;
      const chainAfter =
        callee === "expect" ? codeOnly.slice(chainStart, Math.min(bodyEnd, chainStart + 80)) : "";

      checkJsAssertionTautology(
        norm,
        callee,
        a0Norm,
        a1Norm,
        chainAfter,
        source,
        codeOnly,
        chainStart,
        aLine,
        violations,
      );

      if (!isJsExistenceOnlyAssertion(callee, a0Code, a1Code, chainAfter)) {
        substantiveCount += 1;
      }
    }

    if (substantiveCount === 0) {
      violations.push({
        file: norm,
        line: callLine,
        gate: "test-quality",
        message: `Test "${title ?? "<unnamed>"}" only performs existence/typeof assertions without checking values, behavior, or errors.`,
      });
    }
  }

  // 6.6: Duplicate titles & near-duplicate copy-paste bodies
  checkDuplicateAndCopyPasteBodies(norm, cases, violations, "test title");

  return { cases: cases.length, asserts: totalAsserts };
}

function isPyExistenceOnlyAssertion(callee, arg0Code) {
  const c0 = arg0Code.trim();
  if (callee === "self.assertIsNotNone") return true;
  if (callee === "self.assertTrue") {
    return PY_EXIST_IDENT_RE.test(c0) || PY_EXIST_CALLABLE_RE.test(c0);
  }
  return false;
}

function checkPyTestQuality(norm, pySource, pyScanned, violations) {
  const { codeOnly, strings } = pyScanned;

  // 6.1: Skipped / disabled Python tests
  for (const m of codeOnly.matchAll(PY_SKIP_DECORATOR_RE)) {
    violations.push({
      file: norm,
      line: lineNumberAt(codeOnly, m.index ?? 0),
      gate: "test-quality",
      message: `Skipped Python test decorator "${m[0].trim()}" is forbidden.`,
    });
  }
  for (const m of codeOnly.matchAll(PY_SKIP_CALL_RE)) {
    violations.push({
      file: norm,
      line: lineNumberAt(codeOnly, m.index ?? 0),
      gate: "test-quality",
      message: `Skipped Python test call "${m[0].trim()}" is forbidden.`,
    });
  }

  // 6.5: SUT import/load requirement (must reference a local *_worker module or .py file)
  const hasWorkerImport = PY_WORKER_IMPORT_RE.test(codeOnly);
  const hasWorkerFileRef =
    strings.some((s) => /(?:^|\/)[a-zA-Z_]\w*_worker\.py$/.test(s.value)) ||
    (/\bspec_from_file_location\b/.test(codeOnly) &&
      strings.some((s) => /[a-zA-Z_]\w*\.py$/.test(s.value)));
  if (!hasWorkerImport && !hasWorkerFileRef) {
    violations.push({
      file: norm,
      line: 1,
      gate: "test-quality",
      message:
        "Python test file must import or load a local worker module (e.g. stt_worker / tts_worker).",
    });
  }

  // Extract `def test_*(...):` blocks by indentation
  const codeLines = codeOnly.split("\n");
  const lineOffsets = new Array(codeLines.length);
  let off = 0;
  for (let i = 0; i < codeLines.length; i += 1) {
    lineOffsets[i] = off;
    off += codeLines[i].length + 1;
  }

  const classStack = [];
  const cases = [];
  let totalAsserts = 0;

  for (let i = 0; i < codeLines.length; i += 1) {
    const trimmed = codeLines[i].trim();
    if (trimmed.length === 0) continue;

    const lineIndent = (/^[ \t]*/.exec(codeLines[i])?.[0] ?? "").replace(/\t/g, "    ").length;
    if (!/^["')\]}]/.test(trimmed)) {
      while (classStack.length > 0 && classStack[classStack.length - 1].indent >= lineIndent) {
        classStack.pop();
      }
    }

    const classMatch = /^([ \t]*)class\s+([A-Za-z_][A-Za-z0-9_]*)\b/.exec(codeLines[i]);
    if (classMatch) {
      classStack.push({ indent: lineIndent, name: classMatch[2] });
      continue;
    }

    const defMatch = /^([ \t]*)(?:async\s+)?def\s+(test_[A-Za-z0-9_]*)\s*\(/.exec(codeLines[i]);
    if (!defMatch) continue;

    const defIndent = lineIndent;
    const name = defMatch[2];
    const startLine = i + 1;
    const scopeKey = classStack.map((c) => c.name).join(".");
    const scopeLabel = scopeKey ? `class ${scopeKey}` : "";

    // Advance past multi-line def signature until `:` line
    let headerEnd = i;
    while (headerEnd < codeLines.length && !/:\s*$/.test(codeLines[headerEnd])) {
      headerEnd += 1;
    }
    const bodyStartIdx = headerEnd + 1;
    let bodyEndIdx = bodyStartIdx;
    while (bodyEndIdx < codeLines.length) {
      const ln = codeLines[bodyEndIdx];
      const lnTrim = ln.trim();
      if (lnTrim.length > 0 && !/^["')\]}]/.test(lnTrim)) {
        const indent = (/^[ \t]*/.exec(ln)?.[0] ?? "").replace(/\t/g, "    ").length;
        if (indent <= defIndent) break;
      }
      bodyEndIdx += 1;
    }

    const bodyStartOff =
      bodyStartIdx < lineOffsets.length ? lineOffsets[bodyStartIdx] : codeOnly.length;
    const bodyEndOff = bodyEndIdx < lineOffsets.length ? lineOffsets[bodyEndIdx] : codeOnly.length;
    const bodyCode = codeOnly.slice(bodyStartOff, bodyEndOff);
    const bodyLines = bodyEndIdx - bodyStartIdx;

    cases.push({
      title: name,
      line: startLine,
      bodyCode,
      bodyLines,
      externalCallback: false,
      scopeKey,
      scopeLabel,
    });

    // 6.4: Swallowed errors (`except ...: pass` / `...`)
    for (let li = bodyStartIdx; li < bodyEndIdx; li += 1) {
      const exMatch = /^([ \t]*)except(?:\s+[^:]+)?\s*:(.*)$/.exec(codeLines[li]);
      if (!exMatch) continue;
      const exIndent = exMatch[1].replace(/\t/g, "    ").length;
      const rest = exMatch[2].trim();
      if (rest === "pass" || rest === "...") {
        violations.push({
          file: norm,
          line: li + 1,
          gate: "test-quality",
          message: `Empty "${codeLines[li].trim()}" swallows errors inside test; use self.assertRaises instead.`,
        });
        continue;
      }
      if (rest.length === 0) {
        const blockLines = [];
        for (let k = li + 1; k < bodyEndIdx; k += 1) {
          const kl = codeLines[k];
          if (kl.trim().length === 0) continue;
          const kIndent = (/^[ \t]*/.exec(kl)?.[0] ?? "").replace(/\t/g, "    ").length;
          if (kIndent <= exIndent) break;
          blockLines.push(kl.trim());
        }
        if (blockLines.length === 1 && (blockLines[0] === "pass" || blockLines[0] === "...")) {
          violations.push({
            file: norm,
            line: li + 1,
            gate: "test-quality",
            message:
              'Empty "except: pass" swallows errors inside test; use self.assertRaises instead.',
          });
        }
      }
    }

    // 6.2 & 6.3: Assertions, tautologies & existence-only checks
    const callMatches = [...bodyCode.matchAll(PY_ASSERT_CALL_RE)];
    const stmtMatches = [...bodyCode.matchAll(PY_ASSERT_STMT_RE)];
    const assertCount = callMatches.length + stmtMatches.length;
    totalAsserts += assertCount;

    if (assertCount === 0) {
      violations.push({
        file: norm,
        line: startLine,
        gate: "test-quality",
        message: `Python test "${name}" has 0 assertions.`,
      });
      continue;
    }

    let substantiveCount = 0;

    for (const cm of callMatches) {
      const aOffset = bodyStartOff + (cm.index ?? 0);
      const aLine = lineNumberAt(codeOnly, aOffset);
      const callee = cm[0].slice(0, -1).replace(/\s+/g, "");
      const aOpen = aOffset + cm[0].length - 1;
      const aClose = findMatchingBracket(codeOnly, aOpen, "(", ")");
      if (aClose === -1) {
        substantiveCount += 1;
        continue;
      }
      const aArgs = splitTopLevelArgs(codeOnly, aOpen + 1, aClose);
      const a0Code = aArgs[0] ? codeOnly.slice(aArgs[0].start, aArgs[0].end) : "";
      const a0Norm = aArgs[0]
        ? normalizeExprForCompare(pySource, codeOnly, aArgs[0].start, aArgs[0].end)
        : "";
      const a1Norm = aArgs[1]
        ? normalizeExprForCompare(pySource, codeOnly, aArgs[1].start, aArgs[1].end)
        : "";

      if (callee === "self.assertTrue" && PY_TRUTHY_LIT_RE.test(a0Norm)) {
        violations.push({
          file: norm,
          line: aLine,
          gate: "test-quality",
          message: `Tautological assertion "self.assertTrue(${a0Norm})" always passes.`,
        });
      } else if (callee === "self.assertFalse" && (a0Norm === "False" || a0Norm === "0")) {
        violations.push({
          file: norm,
          line: aLine,
          gate: "test-quality",
          message: `Tautological assertion "self.assertFalse(${a0Norm})" always passes.`,
        });
      } else if (
        (callee === "self.assertEqual" || callee === "self.assertIs") &&
        a0Norm.length > 0 &&
        a0Norm === a1Norm &&
        PY_PURE_EXPR_RE.test(a0Norm)
      ) {
        violations.push({
          file: norm,
          line: aLine,
          gate: "test-quality",
          message: `Tautological self-equality "${callee}(${a0Norm}, ${a1Norm})" always passes.`,
        });
      }

      if (!isPyExistenceOnlyAssertion(callee, a0Code)) {
        substantiveCount += 1;
      }
    }

    for (const sm of stmtMatches) {
      const sOff = bodyStartOff + (sm.index ?? 0);
      const aLine = lineNumberAt(codeOnly, sOff + sm[0].indexOf("assert"));
      const lineEnd = codeOnly.indexOf("\n", sOff + sm[0].length);
      const exprStart = sOff + sm[0].length;
      const exprEnd = lineEnd === -1 ? bodyEndOff : Math.min(lineEnd, bodyEndOff);
      const exprCode = codeOnly.slice(exprStart, exprEnd).split(",")[0].trim();
      const exprNorm = normalizeExprForCompare(pySource, codeOnly, exprStart, exprEnd).split(
        ",",
      )[0];

      if (PY_TRUTHY_LIT_RE.test(exprNorm)) {
        violations.push({
          file: norm,
          line: aLine,
          gate: "test-quality",
          message: `Tautological statement "assert ${exprNorm}" always passes.`,
        });
      } else {
        const eqParts = exprNorm.split("==");
        if (eqParts.length === 2 && eqParts[0] === eqParts[1] && PY_PURE_EXPR_RE.test(eqParts[0])) {
          violations.push({
            file: norm,
            line: aLine,
            gate: "test-quality",
            message: `Tautological statement "assert ${exprNorm}" always passes.`,
          });
        }
      }

      const isExistOnly =
        /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(exprCode) ||
        /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\s+is\s+not\s+None$/.test(exprCode) ||
        /^callable\([^)]*\)$/.test(exprCode);
      if (!isExistOnly) {
        substantiveCount += 1;
      }
    }

    if (substantiveCount === 0) {
      violations.push({
        file: norm,
        line: startLine,
        gate: "test-quality",
        message: `Python test "${name}" only performs existence checks without asserting values, behavior, or errors.`,
      });
    }
  }

  // 6.6: Duplicate method names & near-duplicate copy-paste bodies
  checkDuplicateAndCopyPasteBodies(norm, cases, violations, "test method");

  return { cases: cases.length, asserts: totalAsserts };
}

const VALID_REGEX_FLAGS_RE = /^[dgimsuvy]*$/;
const CLOSING_JSX_TAG_AFTER_SLASH_RE = /^(?:[A-Za-z][A-Za-z0-9._:-]*)?\s*>/;

function skipRegexLiteral(source, startIdx) {
  const len = source.length;
  if (startIdx + 1 >= len) return -1;
  const first = source[startIdx + 1];
  if (first === "/" || first === "*" || first === "\n" || first === "\r") return -1;

  let i = startIdx + 1;
  let inCharClass = false;
  while (i < len && source[i] !== "\n") {
    const rc = source[i];
    if (rc === "\\" && i + 1 < len && source[i + 1] !== "\n") {
      i += 2;
      continue;
    }
    if (rc === "[") inCharClass = true;
    else if (rc === "]") inCharClass = false;
    else if (rc === "/" && !inCharClass) {
      const closeSlash = i;
      if (
        closeSlash > 0 &&
        source[closeSlash - 1] === "<" &&
        CLOSING_JSX_TAG_AFTER_SLASH_RE.test(source.slice(closeSlash + 1, closeSlash + 128))
      ) {
        return -1;
      }
      let flagEnd = closeSlash + 1;
      while (flagEnd < len && isIdentPart(source[flagEnd])) flagEnd += 1;
      const flags = source.slice(closeSlash + 1, flagEnd);
      if (!VALID_REGEX_FLAGS_RE.test(flags) || new Set(flags).size !== flags.length) {
        return -1;
      }
      return flagEnd;
    }
    i += 1;
  }
  return -1;
}

/**
 * Scan a balanced JSX `{ ... }` attribute expression, skipping comments/regexes/strings/templates
 * and optionally collecting string & template literal chunks (for `className={...}` analysis).
 */
function scanJsxExprBlock(source, openBraceIdx, collectStrings) {
  const len = source.length;
  const strings = [];
  const templateBraceStack = [];
  let depth = 1;
  let i = openBraceIdx + 1;
  let canStartRegex = true;

  function consumeTemplate(startIdx) {
    let j = startIdx;
    let chunk = "";
    while (j < len) {
      const tc = source[j];
      if (tc === "\\" && j + 1 < len) {
        chunk += source[j + 1];
        j += 2;
        continue;
      }
      if (tc === "$" && j + 1 < len && source[j + 1] === "{") {
        if (collectStrings && chunk.length > 0) strings.push(chunk);
        templateBraceStack.push(0);
        canStartRegex = true;
        return j + 2;
      }
      if (tc === "`") {
        if (collectStrings && chunk.length > 0) strings.push(chunk);
        canStartRegex = false;
        return j + 1;
      }
      chunk += tc;
      j += 1;
    }
    if (collectStrings && chunk.length > 0) strings.push(chunk);
    return j;
  }

  while (i < len && depth > 0) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < len && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < len && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i = Math.min(len, i + 2);
      continue;
    }
    if (ch === "/" && next !== ">" && canStartRegex) {
      const endRe = skipRegexLiteral(source, i);
      if (endRe !== -1) {
        i = endRe;
        canStartRegex = false;
        continue;
      }
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let val = "";
      while (i < len && source[i] !== "\n") {
        const sc = source[i];
        if (sc === "\\" && i + 1 < len) {
          val += source[i + 1];
          i += 2;
          continue;
        }
        if (sc === q) {
          i += 1;
          break;
        }
        val += sc;
        i += 1;
      }
      if (collectStrings && val.length > 0) strings.push(val);
      canStartRegex = false;
      continue;
    }
    if (ch === "`") {
      i = consumeTemplate(i + 1);
      continue;
    }
    if (ch === "}" && templateBraceStack.length > 0) {
      const top = templateBraceStack[templateBraceStack.length - 1];
      if (top === 0) {
        templateBraceStack.pop();
        i = consumeTemplate(i + 1);
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = top - 1;
      i += 1;
      canStartRegex = false;
      continue;
    }
    if (ch === "{" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
      i += 1;
      canStartRegex = true;
      continue;
    }
    if (ch === "{") {
      depth += 1;
      i += 1;
      canStartRegex = true;
      continue;
    }
    if (ch === "}") {
      depth -= 1;
      i += 1;
      canStartRegex = false;
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(source[i])) i += 1;
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(source.slice(start, i));
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      while (i < len && (isIdentPart(source[i]) || source[i] === ".")) i += 1;
      canStartRegex = false;
      continue;
    }
    const isArrow = ch === ">" && i > 0 && source[i - 1] === "=";
    canStartRegex = isArrow || REGEX_PRECEDING_PUNCT.has(ch);
    i += 1;
  }

  return { end: i, strings };
}

/**
 * Scan a JSX `<button ...>` opening/self-closing tag starting at `tagStart`, extracting
 * its `className` string/template chunks. Returns null if not a valid JSX opening tag.
 */
function scanJsxButtonOpeningTag(source, tagStart) {
  const len = source.length;
  let i = tagStart + 7; // after "<button"
  if (i >= len) return null;
  const afterName = source[i];
  if (
    afterName !== ">" &&
    afterName !== "/" &&
    afterName !== " " &&
    afterName !== "\t" &&
    afterName !== "\r" &&
    afterName !== "\n"
  ) {
    return null;
  }

  const classNameChunks = [];
  const skipWsAndComments = () => {
    while (i < len) {
      const c = source[i];
      const nx = i + 1 < len ? source[i + 1] : "";
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        i += 1;
      } else if (c === "/" && nx === "/") {
        i += 2;
        while (i < len && source[i] !== "\n") i += 1;
      } else if (c === "/" && nx === "*") {
        i += 2;
        while (i + 1 < len && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
        i = Math.min(len, i + 2);
      } else {
        break;
      }
    }
  };

  while (i < len) {
    skipWsAndComments();
    if (i >= len) return null;
    const ch = source[i];
    if (ch === "/" && i + 1 < len && source[i + 1] === ">") {
      return { end: i + 2, selfClosing: true, classNameText: classNameChunks.join(" ") };
    }
    if (ch === ">") {
      return { end: i + 1, selfClosing: false, classNameText: classNameChunks.join(" ") };
    }
    if (ch === "{") {
      const expr = scanJsxExprBlock(source, i, false);
      i = expr.end;
      continue;
    }
    if (isIdentStart(ch)) {
      const nameStart = i;
      while (i < len && (isIdentPart(source[i]) || source[i] === "-" || source[i] === ":")) {
        i += 1;
      }
      const attrName = source.slice(nameStart, i);
      skipWsAndComments();
      if (i < len && source[i] === "=") {
        i += 1;
        skipWsAndComments();
        if (i >= len) return null;
        const vc = source[i];
        if (vc === '"' || vc === "'") {
          const valStart = i + 1;
          i += 1;
          while (i < len && source[i] !== vc) i += 1;
          if (i >= len) return null;
          if (attrName === "className") {
            classNameChunks.push(source.slice(valStart, i));
          }
          i += 1;
        } else if (vc === "{") {
          const expr = scanJsxExprBlock(source, i, attrName === "className");
          if (attrName === "className") {
            for (const s of expr.strings) classNameChunks.push(s);
          }
          i = expr.end;
        } else {
          return null;
        }
      }
      continue;
    }
    return null;
  }

  return null;
}

/**
 * Scan TSX source for real JSX `<button>` open, self-closing, and `</button>` close events,
 * ignoring JS/JSX comments, string/template/regex literals, and prose apostrophes in JSX text.
 */
function scanTsxButtonEvents(source) {
  const len = source.length;
  const events = [];
  const templateBraceStack = [];
  let i = 0;
  let canStartRegex = true;

  function consumeTemplateBody(startIdx) {
    let j = startIdx;
    while (j < len) {
      const tc = source[j];
      if (tc === "\\" && j + 1 < len) {
        j += 2;
        continue;
      }
      if (tc === "$" && j + 1 < len && source[j + 1] === "{") {
        templateBraceStack.push(0);
        canStartRegex = true;
        return j + 2;
      }
      if (tc === "`") {
        canStartRegex = false;
        return j + 1;
      }
      j += 1;
    }
    return j;
  }

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : "";

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1;
      continue;
    }
    // Block comment (also covers JSX `{/* ... */}`)
    if (ch === "/" && next === "*") {
      i += 2;
      while (i + 1 < len && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i = Math.min(len, i + 2);
      continue;
    }
    // Single-line comment (skip URI schemes like https:// inside JSX text)
    if (
      ch === "/" &&
      next === "/" &&
      !URI_SCHEME_PREFIX_RE.test(source.slice(Math.max(0, i - 12), i))
    ) {
      i += 2;
      while (i < len && source[i] !== "\n") i += 1;
      continue;
    }
    // Regex literal (never `/>`, never `</...`, never right after `>` in TSX text)
    if (ch === "/" && next !== ">" && canStartRegex) {
      const endRe = skipRegexLiteral(source, i);
      if (endRe !== -1) {
        i = endRe;
        canStartRegex = false;
        continue;
      }
    }
    // Template literal
    if (ch === "`") {
      i = consumeTemplateBody(i + 1);
      continue;
    }
    // Template `${...}` brace tracking
    if (ch === "}" && templateBraceStack.length > 0) {
      const top = templateBraceStack[templateBraceStack.length - 1];
      if (top === 0) {
        templateBraceStack.pop();
        i = consumeTemplateBody(i + 1);
        continue;
      }
      templateBraceStack[templateBraceStack.length - 1] = top - 1;
      i += 1;
      canStartRegex = false;
      continue;
    }
    if (ch === "{" && templateBraceStack.length > 0) {
      templateBraceStack[templateBraceStack.length - 1] += 1;
      i += 1;
      canStartRegex = true;
      continue;
    }
    // Quoted JS string literal (skip prose apostrophes/inch marks like `Don't` or `5"` in JSX text)
    if (ch === '"' || ch === "'") {
      const prev = i > 0 ? source[i - 1] : "";
      if (!isIdentPart(prev)) {
        let j = i + 1;
        while (j < len && source[j] !== "\n") {
          if (source[j] === "\\" && j + 1 < len && source[j + 1] !== "\n") {
            j += 2;
            continue;
          }
          if (source[j] === ch) break;
          j += 1;
        }
        if (j < len && source[j] === ch) {
          i = j + 1;
          canStartRegex = false;
          continue;
        }
      }
      i += 1;
      canStartRegex = false;
      continue;
    }
    // Closing `</button>`
    if (ch === "<" && source.startsWith("</button", i)) {
      let j = i + 8;
      while (
        j < len &&
        (source[j] === " " || source[j] === "\t" || source[j] === "\r" || source[j] === "\n")
      ) {
        j += 1;
      }
      if (j < len && source[j] === ">") {
        events.push({ kind: "close", start: i, end: j + 1, line: lineNumberAt(source, i) });
        i = j + 1;
        canStartRegex = false;
        continue;
      }
    }
    // Opening or self-closing `<button ...>`
    if (ch === "<" && source.startsWith("<button", i)) {
      const prev = i > 0 ? source[i - 1] : "";
      const isTsGenericCall = isIdentPart(prev) && source[i + 7] === ">" && source[i + 8] === "(";
      if (!isTsGenericCall) {
        const tag = scanJsxButtonOpeningTag(source, i);
        if (tag !== null) {
          events.push({
            kind: tag.selfClosing ? "self" : "open",
            start: i,
            end: tag.end,
            line: lineNumberAt(source, i),
            classNameText: tag.classNameText,
          });
          i = tag.end;
          canStartRegex = false;
          continue;
        }
      }
    }
    if (isIdentStart(ch)) {
      const start = i;
      while (i < len && isIdentPart(source[i])) i += 1;
      canStartRegex = REGEX_PRECEDING_KEYWORDS.has(source.slice(start, i));
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      while (i < len && (isIdentPart(source[i]) || source[i] === ".")) i += 1;
      canStartRegex = false;
      continue;
    }
    // In TSX, `<` and `>` (except `=>`) must not arm regex scanning.
    const isArrow = ch === ">" && i > 0 && source[i - 1] === "=";
    canStartRegex = isArrow || REGEX_PRECEDING_PUNCT.has(ch);
    i += 1;
  }

  return events;
}

function checkUiAntipatterns(norm, source, violations) {
  if (!source.includes("<button")) return;
  const events = scanTsxButtonEvents(source);
  const openStack = [];

  for (const ev of events) {
    if (ev.kind === "open" || ev.kind === "self") {
      if (openStack.length > 0) {
        const outer = openStack[openStack.length - 1];
        violations.push({
          file: norm,
          line: ev.line,
          gate: "ui-antipatterns",
          message: `Nested <button> inside <button> (opened at line ${outer.line}) is invalid HTML and breaks click accessibility/Playwright. Use sibling <button> elements inside a non-interactive container.`,
        });
      }

      const hasOverlayClasses =
        TW_ABSOLUTE_RE.test(ev.classNameText) && TW_INSET_ZERO_RE.test(ev.classNameText);
      if (hasOverlayClasses && ev.kind === "self") {
        violations.push({
          file: norm,
          line: ev.line,
          gate: "ui-antipatterns",
          message:
            'Self-closing overlay <button className="...absolute inset-0..." /> intercepts pointer events on sibling text (breaks Playwright getByText().click()). Wrap clickable text directly in a native <button> with sibling action <button>s.',
        });
      }
      if (ev.kind === "open") {
        openStack.push({
          line: ev.line,
          start: ev.start,
          end: ev.end,
          hasOverlayClasses,
        });
      }
    } else if (ev.kind === "close" && openStack.length > 0) {
      const opened = openStack.pop();
      if (opened.hasOverlayClasses) {
        const inner = source
          .slice(opened.end, ev.start)
          .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
          .trim();
        const nearby = source.slice(
          Math.max(0, opened.start - OVERLAY_NEARBY_WINDOW_CHARS),
          Math.min(source.length, ev.end + OVERLAY_NEARBY_WINDOW_CHARS),
        );
        if (inner.length === 0 || TW_POINTER_EVENTS_NONE_RE.test(nearby)) {
          violations.push({
            file: norm,
            line: opened.line,
            gate: "ui-antipatterns",
            message:
              'Overlay <button className="...absolute inset-0..."> paired with empty content or pointer-events-none sibling intercepts pointer events (breaks Playwright getByText().click()). Wrap clickable text directly in a native <button> with sibling action <button>s.',
          });
        }
      }
    }
  }
}

function isZeroSuppressionTarget(relPath) {
  if (!/^(?:apps|packages|scripts)\//.test(relPath)) return false;
  if (!CODE_EXT_RE.test(relPath) && !PY_EXT_RE.test(relPath)) return false;
  if (relPath === SELF_REL_PATH) return false;
  if (relPath === "packages/shared/src/emoji-catalog.ts") return false;
  if (IGNORED_DIR_RE.test(relPath) || VENDORED_ASSET_RE.test(relPath) || FIXTURE_RE.test(relPath)) {
    return false;
  }
  return true;
}

function isModuleBoundaryTarget(relPath) {
  if (!CODE_EXT_RE.test(relPath)) return false;
  if (IGNORED_DIR_RE.test(relPath)) return false;
  return (
    relPath.startsWith("packages/shared/src/") ||
    relPath.startsWith("apps/web/src/") ||
    relPath.startsWith("apps/desktop/src/") ||
    relPath.startsWith("apps/mobile/src/") ||
    relPath.startsWith("apps/api/src/")
  );
}

function isContractSsotTarget(relPath) {
  if (!TS_EXT_RE.test(relPath)) return false;
  if (relPath.startsWith("packages/shared/")) return false;
  if (relPath === SELF_REL_PATH) return false;
  if (IGNORED_DIR_RE.test(relPath) || VENDORED_ASSET_RE.test(relPath)) return false;
  return true;
}

function isSecretScanTarget(relPath, rawBuffer) {
  if (relPath === SELF_REL_PATH) return false;
  if (
    IGNORED_DIR_RE.test(relPath) ||
    VENDORED_ASSET_RE.test(relPath) ||
    LOCKFILE_RE.test(relPath)
  ) {
    return false;
  }
  if (BINARY_EXT_RE.test(relPath)) return false;
  if (rawBuffer.length > MAX_SECRET_SCAN_BYTES) return false;
  const sampleLen = Math.min(rawBuffer.length, 8192);
  for (let i = 0; i < sampleLen; i += 1) {
    if (rawBuffer[i] === 0) return false;
  }
  return true;
}

/**
 * Run all content-based guardrail checks on a single file.
 */
export function checkFileContent(relPath, text, options = {}) {
  const norm = normalizeRelPath(relPath);
  const violations = [];
  const shrunk = [];
  let testTelemetry = null;

  const needZeroSup = isZeroSuppressionTarget(norm);
  const needBoundary = isModuleBoundaryTarget(norm);
  const needContract = isContractSsotTarget(norm);
  const needSize = isSizeRatchetTarget(norm);
  const needTestQuality = isTestQualityTarget(norm);
  const needUiAntipatterns = isUiAntipatternTarget(norm);
  const isJsTest = needTestQuality && JS_TEST_FILE_RE.test(norm);
  const isPyFile = PY_EXT_RE.test(norm);
  const isPyTest = needTestQuality && PY_TEST_FILE_RE.test(norm);
  const scanSecrets = options.scanSecrets !== false;

  const scanned =
    (!isPyFile && needZeroSup) || needBoundary || needContract || isJsTest ? scanJsTs(text) : null;
  const pySource = (isPyFile && needZeroSup) || isPyTest ? text.replace(/\r\n/g, "\n") : null;
  const pyScanned = pySource !== null ? scanPython(pySource) : null;

  // Gate 1: Zero-Suppression
  if (needZeroSup) {
    if (isPyFile && pyScanned !== null) {
      for (const comment of pyScanned.comments) {
        for (const match of comment.text.matchAll(PY_SUPPRESSION_RE)) {
          violations.push({
            file: norm,
            line: comment.line,
            gate: "zero-suppression",
            message: `Forbidden Python lint/type suppression "${match[0]}" found.`,
          });
        }
      }
    } else if (scanned !== null) {
      for (const match of text.matchAll(SUPPRESSION_RE)) {
        violations.push({
          file: norm,
          line: lineNumberAt(text, match.index ?? 0),
          gate: "zero-suppression",
          message: `Forbidden lint/type suppression "${match[0]}" found.`,
        });
      }
      if (TS_EXT_RE.test(norm)) {
        for (const match of scanned.codeOnly.matchAll(EXPLICIT_ANY_RE)) {
          violations.push({
            file: norm,
            line: lineNumberAt(scanned.codeOnly, match.index ?? 0),
            gate: "zero-suppression",
            message: `Forbidden explicit any ("${match[0].trim()}") found; use a concrete type or unknown.`,
          });
        }
      }
    }
  }

  // Gate 2: Module Boundary Enforcement
  if (needBoundary && scanned !== null) {
    for (const imp of scanned.imports) {
      const reason = checkImportBoundary(norm, imp.specifier);
      if (reason !== null) {
        violations.push({
          file: norm,
          line: imp.line,
          gate: "module-boundaries",
          message: reason,
        });
      }
    }
  }

  // Gate 3: Contract Single-Source-of-Truth
  if (needContract && scanned !== null) {
    for (const match of scanned.codeOnly.matchAll(SHARED_CONTRACT_RE)) {
      violations.push({
        file: norm,
        line: lineNumberAt(scanned.codeOnly, match.index ?? 0),
        gate: "contract-ssot",
        message: `Do not redeclare shared contract "${match[1]}" outside packages/shared/.`,
      });
    }
    if (norm !== AUTH_TOKEN_CANONICAL_PATH) {
      for (const match of scanned.codeOnly.matchAll(AUTH_TOKEN_CONTRACT_RE)) {
        violations.push({
          file: norm,
          line: lineNumberAt(scanned.codeOnly, match.index ?? 0),
          gate: "contract-ssot",
          message: `Do not redeclare auth token contract "${match[1]}" outside packages/shared/ or ${AUTH_TOKEN_CANONICAL_PATH}.`,
        });
      }
    }
  }

  // Gate 4b: Secret Content Scan (fast-path full-text test before line scan)
  if (scanSecrets && norm !== SELF_REL_PATH) {
    let lines = null;
    for (const rule of SECRET_RULES) {
      if (!rule.pattern.test(text)) continue;
      if (lines === null) {
        lines = text.replace(/\r\n/g, "\n").split("\n");
      }
      for (let idx = 0; idx < lines.length; idx += 1) {
        if (rule.pattern.test(lines[idx])) {
          violations.push({
            file: norm,
            line: idx + 1,
            gate: "secret-hygiene",
            message: `Potential ${rule.name} detected (matched content redacted).`,
          });
        }
      }
    }
  }

  // Gate 5: File-Size Ratchet
  if (needSize && options.baseline) {
    const maxDefault = options.baseline.maxLinesDefault ?? DEFAULT_MAX_LINES;
    const overrides = options.baseline.overrides ?? {};
    const hasOverride = Object.hasOwn(overrides, norm);
    const limit = hasOverride ? overrides[norm] : maxDefault;
    const lines = countLines(text);

    if (lines > limit) {
      violations.push({
        file: norm,
        line: 1,
        gate: "file-size-ratchet",
        message: `File has ${lines} lines, exceeding ${hasOverride ? "baseline ratchet" : "default"} limit of ${limit} lines. Split into smaller modules.`,
      });
    } else if (hasOverride && lines < limit) {
      shrunk.push({ file: norm, previous: limit, current: lines });
    }
  }

  // Gate 6: Test Quality (anti-slop & test file-size ratchet)
  if (needTestQuality) {
    if (isJsTest && scanned !== null) {
      testTelemetry = checkJsTestQuality(norm, text, scanned, violations);
    } else if (isPyTest && pySource !== null && pyScanned !== null) {
      testTelemetry = checkPyTestQuality(norm, pySource, pyScanned, violations);
    }

    if (options.baseline) {
      const maxTestDefault = options.baseline.maxTestLinesDefault ?? DEFAULT_MAX_TEST_LINES;
      const testOverrides = options.baseline.testOverrides ?? {};
      const hasOverride = Object.hasOwn(testOverrides, norm);
      const limit = hasOverride ? testOverrides[norm] : maxTestDefault;
      const lines = countLines(text);

      if (lines > limit) {
        violations.push({
          file: norm,
          line: 1,
          gate: "test-quality",
          message: `Test file has ${lines} lines, exceeding ${hasOverride ? "baseline test ratchet" : "default test"} limit of ${limit} lines. Split into focused test files.`,
        });
      } else if (hasOverride && lines < limit) {
        shrunk.push({ file: norm, previous: limit, current: lines });
      }
    }
  }

  // Gate 7: UI Anti-Patterns (web TSX)
  if (needUiAntipatterns) {
    checkUiAntipatterns(norm, text, violations);
  }

  return { violations, shrunk, testTelemetry };
}

function listGitFiles(mode) {
  const args =
    mode === "staged"
      ? ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]
      : ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];

  const out = execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });

  return out
    .split("\0")
    .filter((entry) => entry.length > 0)
    .map(normalizeRelPath);
}

function readBaseline() {
  if (!fs.existsSync(BASELINE_ABS_PATH)) {
    throw new Error(
      `Missing ${BASELINE_REL_PATH}. Run "node scripts/guardrails.mjs --update-baseline" first.`,
    );
  }
  const parsed = JSON.parse(fs.readFileSync(BASELINE_ABS_PATH, "utf8"));
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof parsed.maxLinesDefault !== "number" ||
    typeof parsed.overrides !== "object" ||
    parsed.overrides === null ||
    (parsed.maxTestLinesDefault !== undefined && typeof parsed.maxTestLinesDefault !== "number") ||
    (parsed.testOverrides !== undefined &&
      (typeof parsed.testOverrides !== "object" || parsed.testOverrides === null))
  ) {
    throw new Error(
      `Malformed ${BASELINE_REL_PATH}: expected { maxLinesDefault, overrides, maxTestLinesDefault?, testOverrides? }.`,
    );
  }
  return {
    maxLinesDefault: parsed.maxLinesDefault,
    overrides: parsed.overrides,
    maxTestLinesDefault: parsed.maxTestLinesDefault ?? DEFAULT_MAX_TEST_LINES,
    testOverrides: parsed.testOverrides ?? {},
  };
}

function diffRatchetEntries(prevMap, nextEntries, defaultLimit) {
  const nextMap = Object.fromEntries(nextEntries);
  const added = [];
  const raised = [];
  let tightened = 0;
  let removed = 0;

  for (const [file, lines] of nextEntries) {
    if (!Object.hasOwn(prevMap, file)) {
      added.push({ file, current: lines, limit: defaultLimit });
    } else if (lines < prevMap[file]) {
      tightened += 1;
    } else if (lines > prevMap[file]) {
      raised.push({ file, current: lines, previous: prevMap[file] });
    }
  }
  for (const file of Object.keys(prevMap)) {
    if (!Object.hasOwn(nextMap, file)) {
      removed += 1;
    }
  }
  return { nextMap, added, raised, tightened, removed };
}

function updateBaseline({ allowRaise = false } = {}) {
  const startMs = performance.now();
  const prevBaseline = fs.existsSync(BASELINE_ABS_PATH)
    ? readBaseline()
    : { overrides: {}, testOverrides: {} };

  const files = listGitFiles("all");
  const nextSourceEntries = [];
  const nextTestEntries = [];

  for (const relPath of files) {
    const isSrcTarget = isSizeRatchetTarget(relPath);
    const isTestTarget = isTestQualityTarget(relPath);
    if (!isSrcTarget && !isTestTarget) continue;

    const absPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;

    const text = fs.readFileSync(absPath, "utf8");
    const lines = countLines(text);
    if (isSrcTarget && lines > DEFAULT_MAX_LINES) {
      nextSourceEntries.push([relPath, lines]);
    }
    if (isTestTarget && lines > DEFAULT_MAX_TEST_LINES) {
      nextTestEntries.push([relPath, lines]);
    }
  }

  const byKey = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  nextSourceEntries.sort(byKey);
  nextTestEntries.sort(byKey);

  const srcDiff = diffRatchetEntries(prevBaseline.overrides, nextSourceEntries, DEFAULT_MAX_LINES);
  const testDiff = diffRatchetEntries(
    prevBaseline.testOverrides,
    nextTestEntries,
    DEFAULT_MAX_TEST_LINES,
  );

  const addedEntries = [...srcDiff.added, ...testDiff.added];
  const raisedEntries = [...srcDiff.raised, ...testDiff.raised];
  const tightened = srcDiff.tightened + testDiff.tightened;
  const removed = srcDiff.removed + testDiff.removed;

  if (!allowRaise && (raisedEntries.length > 0 || addedEntries.length > 0)) {
    console.error(
      `[guardrails] REFUSED to update ${BASELINE_REL_PATH}: --update-baseline is strictly tighten-only by default.`,
    );
    for (const item of raisedEntries) {
      console.error(
        `  [grown] ${item.file}: ${item.current} lines (exceeds existing baseline limit of ${item.previous} lines)`,
      );
    }
    for (const item of addedEntries) {
      console.error(
        `  [new]   ${item.file}: ${item.current} lines (exceeds default limit of ${item.limit} lines)`,
      );
    }
    console.error(
      "[guardrails] Decompose the oversized file(s) into smaller modules instead of raising the baseline.",
    );
    console.error(
      "[guardrails] Only a human intentionally approving a baseline raise may run: " +
        "node scripts/guardrails.mjs --update-baseline --allow-raise",
    );
    process.exit(1);
  }

  const baselineObj = {
    maxLinesDefault: DEFAULT_MAX_LINES,
    overrides: srcDiff.nextMap,
    maxTestLinesDefault: DEFAULT_MAX_TEST_LINES,
    testOverrides: testDiff.nextMap,
  };
  fs.writeFileSync(BASELINE_ABS_PATH, `${JSON.stringify(baselineObj, null, 2)}\n`, "utf8");

  const elapsedMs = Math.round(performance.now() - startMs);
  const modeLabel = allowRaise ? "allow-raise" : "tighten-only";
  console.log(
    `[guardrails] Updated ${BASELINE_REL_PATH} (${modeLabel}): ${nextSourceEntries.length} src file(s) > ${DEFAULT_MAX_LINES}L, ` +
      `${nextTestEntries.length} test file(s) > ${DEFAULT_MAX_TEST_LINES}L ` +
      `(added: ${addedEntries.length}, tightened: ${tightened}, raised: ${raisedEntries.length}, removed: ${removed}) in ${elapsedMs}ms.`,
  );
}

function runCheck(mode) {
  const startMs = performance.now();
  const baseline = readBaseline();
  const files = listGitFiles(mode);

  const violations = [];
  const shrunkFiles = [];
  const stats = {
    inspected: 0,
    zeroSuppression: 0,
    moduleBoundaries: 0,
    contractSsot: 0,
    secretScan: 0,
    fileSize: 0,
    testFiles: 0,
    testCases: 0,
    testAsserts: 0,
    uiAntipatterns: 0,
  };

  for (const relPath of files) {
    stats.inspected += 1;

    const pathViolation = checkForbiddenPath(relPath);
    if (pathViolation !== null) {
      violations.push(pathViolation);
    }

    const absPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;

    const needZeroSup = isZeroSuppressionTarget(relPath);
    const needBoundary = isModuleBoundaryTarget(relPath);
    const needContract = isContractSsotTarget(relPath);
    const needSize = isSizeRatchetTarget(relPath);
    const needTestQuality = isTestQualityTarget(relPath);
    const needUiAntipatterns = isUiAntipatternTarget(relPath);

    // Avoid reading large binary/ignored files unless needed.
    const couldScanSecrets =
      relPath !== SELF_REL_PATH &&
      !IGNORED_DIR_RE.test(relPath) &&
      !VENDORED_ASSET_RE.test(relPath) &&
      !LOCKFILE_RE.test(relPath) &&
      !BINARY_EXT_RE.test(relPath) &&
      stat.size <= MAX_SECRET_SCAN_BYTES;

    if (
      !needZeroSup &&
      !needBoundary &&
      !needContract &&
      !needSize &&
      !needTestQuality &&
      !needUiAntipatterns &&
      !couldScanSecrets
    ) {
      continue;
    }

    const rawBuf = fs.readFileSync(absPath);
    const doSecretScan = couldScanSecrets && isSecretScanTarget(relPath, rawBuf);
    if (
      !needZeroSup &&
      !needBoundary &&
      !needContract &&
      !needSize &&
      !needTestQuality &&
      !needUiAntipatterns &&
      !doSecretScan
    ) {
      continue;
    }

    if (needZeroSup) stats.zeroSuppression += 1;
    if (needBoundary) stats.moduleBoundaries += 1;
    if (needContract) stats.contractSsot += 1;
    if (doSecretScan) stats.secretScan += 1;
    if (needSize) stats.fileSize += 1;
    if (needUiAntipatterns) stats.uiAntipatterns += 1;

    const text = rawBuf.toString("utf8");
    const result = checkFileContent(relPath, text, {
      baseline,
      scanSecrets: doSecretScan,
    });
    if (result.testTelemetry !== null) {
      stats.testFiles += 1;
      stats.testCases += result.testTelemetry.cases;
      stats.testAsserts += result.testTelemetry.asserts;
    }
    for (const v of result.violations) {
      violations.push(v);
    }
    for (const s of result.shrunk) {
      shrunkFiles.push(s);
    }
  }

  const elapsedMs = Math.round(performance.now() - startMs);

  if (shrunkFiles.length > 0) {
    const sample = shrunkFiles
      .slice(0, 5)
      .map((s) => `${s.file} (${s.previous} -> ${s.current})`)
      .join(", ");
    console.log(
      `[guardrails] Tip: ${shrunkFiles.length} file(s) shrank below their size baseline ` +
        `(${sample}${shrunkFiles.length > 5 ? ", ..." : ""}). ` +
        `Run "node scripts/guardrails.mjs --update-baseline" to tighten the ratchet!`,
    );
  }

  if (violations.length > 0) {
    console.error(`[guardrails] FAILED with ${violations.length} violation(s) in ${elapsedMs}ms:`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} [${v.gate}] ${v.message}`);
    }
    process.exit(1);
  }

  const scopeLabel = mode === "staged" ? "staged" : "repo";
  console.log(
    `[guardrails] PASS (${scopeLabel}): ${stats.inspected} files inspected ` +
      `(suppression: ${stats.zeroSuppression}, boundaries: ${stats.moduleBoundaries}, ` +
      `contracts: ${stats.contractSsot}, secrets: ${stats.secretScan}, size: ${stats.fileSize}, ` +
      `tests: ${stats.testFiles} files / ${stats.testCases} cases / ${stats.testAsserts} asserts, ` +
      `ui: ${stats.uiAntipatterns}) ` +
      `in ${elapsedMs}ms.`,
  );
}

function main() {
  const args = process.argv.slice(2);
  let staged = false;
  let update = false;
  let allowRaise = false;

  for (const arg of args) {
    if (arg === "--") {
      continue;
    }
    if (arg === "--staged") {
      staged = true;
    } else if (arg === "--update-baseline") {
      update = true;
    } else if (arg === "--allow-raise") {
      allowRaise = true;
    } else {
      console.error(
        `[guardrails] Unknown argument "${arg}". Supported flags: --staged, --update-baseline, --allow-raise`,
      );
      process.exit(2);
    }
  }

  if (allowRaise && !update) {
    console.error("[guardrails] --allow-raise can only be used together with --update-baseline.");
    process.exit(2);
  }

  if (update) {
    updateBaseline({ allowRaise });
    return;
  }

  runCheck(staged ? "staged" : "all");
}

const isDirectRun =
  process.argv[1] !== undefined &&
  fs.realpathSync(path.resolve(process.argv[1])) ===
    fs.realpathSync(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
