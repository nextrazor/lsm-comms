export interface HighlightToken {
  text: string;
  kind: "plain" | "keyword" | "string" | "comment" | "number" | "type" | "fn";
}

const KEYWORDS = new Set([
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "delete",
  "do",
  "elif",
  "else",
  "enum",
  "except",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "interface",
  "let",
  "new",
  "nil",
  "None",
  "null",
  "of",
  "pass",
  "raise",
  "readonly",
  "return",
  "self",
  "static",
  "switch",
  "this",
  "throw",
  "true",
  "True",
  "False",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
  "SELECT",
  "FROM",
  "WHERE",
  "WITH",
  "AS",
  "ORDER",
  "BY",
  "DESC",
  "ASC",
  "LIMIT",
  "AND",
  "OR",
  "NOT",
  "IS",
  "NULL",
  "JOIN",
  "LEFT",
  "INNER",
  "OVER",
  "PARTITION",
  "GROUP",
  "HAVING",
  "INSERT",
  "INTO",
  "VALUES",
  "UPDATE",
  "SET",
  "DELETE",
  "CREATE",
  "TABLE",
  "INDEX",
  "INTERVAL",
  "echo",
  "exit",
  "then",
  "fi",
  "done",
  "set",
  "local",
]);

const BUILTIN_TYPES = new Set([
  "Promise",
  "AbortSignal",
  "AbortController",
  "Record",
  "Array",
  "Map",
  "Set",
  "Error",
  "Date",
  "Buffer",
  "ReadonlyArray",
  "Partial",
  "Pick",
  "Omit",
  "string",
  "number",
  "boolean",
  "unknown",
  "never",
  "bigint",
  "int",
  "float",
  "str",
  "bool",
  "list",
  "dict",
  "Callable",
  "Awaitable",
  "TypeVar",
  "Exception",
]);

type BlockState = "normal" | "block_comment" | "template" | "py_triple_dq" | "py_triple_sq";

function tokenizeSegment(
  seg: string,
  lang: string,
  isSql: boolean,
  isHashComment: boolean,
  isMarkup: boolean,
): HighlightToken[] {
  if (!seg) return [];
  const re = isHashComment
    ? /(#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
    : isSql
      ? /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g
      : isMarkup
        ? /(<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9:_-]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_-]*\b)/g
        : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|<\/?[A-Za-z][A-Za-z0-9._-]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  const tokens: HighlightToken[] = [];
  let cursor = 0;
  let m: RegExpExecArray | null = re.exec(seg);
  while (m !== null) {
    if (m.index > cursor) tokens.push({ text: seg.slice(cursor, m.index), kind: "plain" });
    const raw = m[0];
    let kind: HighlightToken["kind"] = "plain";
    if (
      raw.startsWith("//") ||
      raw.startsWith("/*") ||
      raw.startsWith("<!--") ||
      (isHashComment && raw.startsWith("#")) ||
      (isSql && raw.startsWith("--"))
    ) {
      kind = "comment";
    } else if (raw.startsWith("<")) {
      kind = "keyword";
    } else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith("`")) {
      kind = "string";
    } else if (/^\d/.test(raw)) {
      kind = "number";
    } else if (KEYWORDS.has(raw) || (isSql && KEYWORDS.has(raw.toUpperCase()))) {
      kind = "keyword";
    } else if (
      (lang !== "html" && lang !== "xml" && BUILTIN_TYPES.has(raw)) ||
      /^[A-Z][A-Za-z0-9_]*$/.test(raw)
    ) {
      kind = "type";
    } else if (seg[m.index + raw.length] === "(") {
      kind = "fn";
    }
    tokens.push({ text: raw, kind });
    cursor = m.index + raw.length;
    m = re.exec(seg);
  }
  if (cursor < seg.length) tokens.push({ text: seg.slice(cursor), kind: "plain" });
  return tokens;
}

export function tokenizeCodeBlock(code: string, language?: string | null): HighlightToken[][] {
  const lang = (language ?? "").trim().toLowerCase();
  const isSql = lang === "sql" || lang === "postgres" || lang === "postgresql";
  const isPy = lang === "py" || lang === "python";
  const isHashComment =
    isPy ||
    lang === "bash" ||
    lang === "sh" ||
    lang === "shell" ||
    lang === "yaml" ||
    lang === "yml";
  const isMarkup = lang === "html" || lang === "xml" || lang === "svg";

  let state: BlockState = "normal";
  return code.split("\n").map((line) => {
    const out: HighlightToken[] = [];
    let idx = 0;
    while (idx < line.length) {
      if (state === "block_comment") {
        const end = line.indexOf("*/", idx);
        if (end === -1) {
          out.push({ text: line.slice(idx), kind: "comment" });
          return out;
        }
        out.push({ text: line.slice(idx, end + 2), kind: "comment" });
        idx = end + 2;
        state = "normal";
        continue;
      }
      if (state === "template") {
        let end = -1;
        for (let k = idx; k < line.length; k += 1) {
          if (line[k] === "\\" && k + 1 < line.length) {
            k += 1;
            continue;
          }
          if (line[k] === "`") {
            end = k;
            break;
          }
        }
        if (end === -1) {
          out.push({ text: line.slice(idx), kind: "string" });
          return out;
        }
        out.push({ text: line.slice(idx, end + 1), kind: "string" });
        idx = end + 1;
        state = "normal";
        continue;
      }
      if (state === "py_triple_dq" || state === "py_triple_sq") {
        const delim = state === "py_triple_dq" ? '"""' : "'''";
        const end = line.indexOf(delim, idx);
        if (end === -1) {
          out.push({ text: line.slice(idx), kind: "string" });
          return out;
        }
        out.push({ text: line.slice(idx, end + 3), kind: "string" });
        idx = end + 3;
        state = "normal";
        continue;
      }

      const rest = line.slice(idx);
      const blockCommentAt = !isHashComment && !isMarkup ? rest.indexOf("/*") : -1;
      const lineCommentAt = !isHashComment && !isMarkup && !isSql ? rest.indexOf("//") : -1;
      const pyDqAt = isPy ? rest.indexOf('"""') : -1;
      const pySqAt = isPy ? rest.indexOf("'''") : -1;
      const backtickAt = !isHashComment && !isSql && !isMarkup ? rest.indexOf("`") : -1;

      const candidates: Array<{ pos: number; kind: BlockState; delim: string }> = [];
      if (blockCommentAt !== -1 && (lineCommentAt === -1 || blockCommentAt < lineCommentAt)) {
        const closeInLine = rest.indexOf("*/", blockCommentAt + 2);
        if (closeInLine === -1) {
          candidates.push({ pos: blockCommentAt, kind: "block_comment", delim: "/*" });
        }
      }
      if (pyDqAt !== -1 && rest.indexOf('"""', pyDqAt + 3) === -1) {
        candidates.push({ pos: pyDqAt, kind: "py_triple_dq", delim: '"""' });
      }
      if (pySqAt !== -1 && rest.indexOf("'''", pySqAt + 3) === -1) {
        candidates.push({ pos: pySqAt, kind: "py_triple_sq", delim: "'''" });
      }
      if (backtickAt !== -1) {
        let closed = false;
        for (let k = backtickAt + 1; k < rest.length; k += 1) {
          if (rest[k] === "\\" && k + 1 < rest.length) {
            k += 1;
            continue;
          }
          if (rest[k] === "`") {
            closed = true;
            break;
          }
        }
        if (!closed && (lineCommentAt === -1 || backtickAt < lineCommentAt)) {
          candidates.push({ pos: backtickAt, kind: "template", delim: "`" });
        }
      }

      candidates.sort((a, b) => a.pos - b.pos);
      const next = candidates[0];
      if (!next) {
        out.push(...tokenizeSegment(rest, lang, isSql, isHashComment, isMarkup));
        break;
      }
      if (next.pos > 0) {
        out.push(...tokenizeSegment(rest.slice(0, next.pos), lang, isSql, isHashComment, isMarkup));
      }
      out.push({
        text: rest.slice(next.pos),
        kind: next.kind === "block_comment" ? "comment" : "string",
      });
      state = next.kind;
      break;
    }
    return out;
  });
}

export function tokenizeCodeLine(line: string, language: string | null): HighlightToken[] {
  return tokenizeCodeBlock(line, language)[0] ?? [];
}

const EXT_BY_LANG: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  py: "py",
  python: "py",
  sql: "sql",
  bash: "sh",
  sh: "sh",
  shell: "sh",
  json: "json",
  yaml: "yml",
  yml: "yml",
  html: "html",
  svg: "svg",
  mermaid: "mmd",
  css: "css",
  md: "md",
  go: "go",
  rust: "rs",
  rs: "rs",
};

export function extensionForCodeLang(language: string | null): string {
  const norm = (language ?? "").trim().toLowerCase();
  return EXT_BY_LANG[norm] ?? "txt";
}
