// clean.ts — vault scan + quality gate + line-based MD cleaner/log-folder + redactor.
import { Glob, CryptoHasher } from "bun";
import { join, relative, basename } from "node:path";

export interface Config {
  vaultDir: string;
  dataDir: string;
  textbookSubdirs: string[];
  publicSubdirs: string[];
  ignoreDirs: string[];
  embedding: { baseUrl: string; model: string; dimensions: number };
  llm: { baseUrl: string; model: string };
  publish: { publicDbPath: string; publicCardsDir: string };
  tagAliases: Record<string, string>;
}

export function loadConfig(path = "./seckb.config.json"): Config {
  const c = JSON.parse(require("node:fs").readFileSync(path, "utf8")) as Config;
  c.embedding.dimensions ||= 1024;
  return c;
}

export type Visibility = "personal" | "public";
export type Kind = "writeup" | "textbook";
export type Status = "active" | "draft" | "skipped";
export type Domain = "redteam" | "blueteam" | "compliance";
export const DOMAINS = ["redteam", "blueteam", "compliance"] as const satisfies readonly Domain[];

export interface ProcessedDoc {
  path: string;        // absolute
  relPath: string;     // relative to vaultDir
  slug: string;
  kind: Kind;
  visibility: Visibility;
  domain: Domain;
  sha256: string;
  status: Status;
  score: number;
  brokenMedia: number;
  tags: string[];
  chainHints: string[];
  cleaned: string;     // cleaned + redacted, safe for egress
}

export function sha256(text: string): string {
  return new CryptoHasher("sha256").update(text).digest("hex");
}

// Append a short relPath (or key) hash so non-ASCII / long names never collide on "doc".
export function slugify(relPath: string, key = relPath): string {
  const base = relPath
    .replace(/\.md$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72) || "doc";
  return `${base}-${sha256(key).slice(0, 6)}`;
}

const FRONT_KEYS = /^(seckb_ignore|seckb_kind|seckb_visibility|seckb_domain)\s*:\s*(.+?)\s*$/;

function parseFrontmatter(text: string): { body: string; fm: Record<string, string> } {
  const fm: Record<string, string> = {};
  if (!text.startsWith("---")) return { body: text, fm };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { body: text, fm };
  for (const line of text.slice(3, end).split("\n")) {
    const m = line.match(FRONT_KEYS);
    if (m) fm[m[1]] = m[2].replace(/^["']|["']$/g, "").toLowerCase();
  }
  const t = text.slice(3, end).match(/^tags[ \t]*:[ \t]*(.*)((?:\r?\n[ \t]*-[ \t]*.+)*)/m); // inline [a, "b"] / a, b / Obsidian "- a" block list
  if (t) fm.tags = t[1] + t[2].replace(/\r?\n[ \t]*-[ \t]*/g, ","); // case kept: aliases are case-sensitive
  return { body: text.slice(end + 4).replace(/^\r?\n/, ""), fm };
}

// Normalize a tag via aliases: exact match first, then nested-prefix (alias + "/...").
export function normalizeTag(t: string, aliases: Record<string, string>): string {
  if (aliases[t]) return aliases[t];
  for (const [k, v] of Object.entries(aliases)) {
    if (t.startsWith(k + "/")) return v + t.slice(k.length);
  }
  return t;
}

const ANSI = /\x1b\[[0-9;]*m/g;

function isNmap(s: string) { return /nmap|Nmap scan report|Starting Nmap|PORT\s+STATE\s+SERVICE/i.test(s); }
function isBrute(s: string) { return /\b(hydra|ffuf|gobuster|dirb|feroxbuster)\b/i.test(s); }

const CMD_CUE = /(^|\s)(sudo|curl|wget|nc|ncat|socat|bash|sh|python\d?|php|perl|ruby|msfconsole|msfvenom|searchsploit|hydra|ffuf|gobuster|sqlmap|ssh|scp|mysql|psql|smbclient|crackmapexec|chmod|chisel|john|hashcat|nmap|impacket)\b/i;

// Fold a single fenced code block's body lines.
function foldFence(lines: string[]): string[] {
  const body = lines.join("\n");
  if (lines.length <= 15) return lines;
  if (isNmap(body)) {
    return lines.filter((l) =>
      /nmap /i.test(l) ||
      /PORT\s+STATE\s+SERVICE/i.test(l) ||
      /^\d{1,5}\/(tcp|udp)\b/.test(l.trim()) ||
      /_http-(title|server-header)/i.test(l) ||
      /^Service Info/i.test(l.trim()) ||
      /Nmap scan report for/i.test(l));
  }
  if (isBrute(body)) {
    return lines.filter((l) =>
      !/\[ATTEMPT\]/i.test(l) && (
        CMD_CUE.test(l) ||
        /login:|password:|\[\d+\]|Status:\s*200|200 GET|FOUND/i.test(l)));
  }
  return lines;
}

// One line-by-line pass: fence-aware folding, embed strip, wikilink, tag extraction.
export function cleanMarkdown(body: string, aliases: Record<string, string>) {
  const out: string[] = [];
  const tags = new Set<string>();
  let brokenMedia = 0;
  let inFence = false;
  let fenceBuf: string[] = [];
  for (let raw of body.split("\n")) {
    const line = raw.replace(ANSI, "");
    if (/^\s*```/.test(line)) {
      if (!inFence) { inFence = true; out.push(line); fenceBuf = []; }
      else { inFence = false; out.push(...foldFence(fenceBuf)); out.push(line); fenceBuf = []; }
      continue;
    }
    if (inFence) { fenceBuf.push(line); continue; }
    let l = line;
    l = l.replace(/!\[\[[^\]]*?\.(png|jpe?g|gif|pdf|webp|svg)[^\]]*?\]\]/gi, () => { brokenMedia++; return ""; });
    l = l.replace(/!\[\[[^\]]*?\]\]/g, () => { brokenMedia++; return ""; });
    l = l.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
    l = l.replace(/\[\[([^\]]+)\]\]/g, "$1");
    for (const m of l.matchAll(/(?:^|\s)#([A-Za-z\u4e00-\u9fff][\w/\u4e00-\u9fff-]*)/g)) {
      tags.add(normalizeTag(m[1], aliases));
    }
    out.push(l);
  }
  if (inFence) out.push(...foldFence(fenceBuf));
  return { cleaned: out.join("\n"), tags: [...tags], brokenMedia };
}

// Pre-egress privacy redaction.
export function redact(text: string): string {
  const lines = text.split("\n");
  // Exact 4-octet RFC1918 only — must not touch version strings like 10.1.48 in `MariaDB 10.1.48`.
  const ip = /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
  const attackerCue = /\/dev\/tcp|(?:^|\s)nc\s|socat|LHOST|bash\s+-i|reverse shell|rlwrap/i;
  const red = lines.map((line) => {
    const role = attackerCue.test(line) ? "<ATTACKER_IP>" : "<TARGET_IP>";
    return line.replace(ip, role);
  }).join("\n");
  return red
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<REDACTED_PRIVATE_KEY>")
    .replace(/\b(?:AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "<REDACTED_SECRET>");
}

export function chainHints(path: string): string[] {
  const base = basename(path).replace(/\.md$/i, "");
  if (!base.includes("&&")) return [];
  return base.split("&&").map((s) => s.trim()).filter(Boolean);
}

function meaningfulChars(body: string): number {
  // Non-whitespace text (code counts): true stubs like Meathead.md measure 0,
  // while a scan-only note keeps enough text to fall through to the draft gate.
  return body.replace(/\s+/g, "").length;
}

// Lines that are nmap *output* (not commands) — port rows, headers, NSE script lines, banners.
function isNmapOutput(line: string): boolean {
  return /^\s*(\d{1,5}\/(tcp|udp)\b|PORT\s+STATE|Starting Nmap|Nmap scan report|Nmap done|Host is up|Not shown|Service Info|MAC Address|Network Distance|OS details|Running:|Device type|Service detection|[|_])/i.test(line) || line.trim() === "";
}

// A doc is scan-only if it has nmap output but no other actionable commands.
function isScanOnly(cleaned: string): boolean {
  const fences = [...cleaned.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]);
  if (!fences.length) return false;
  let hasNmap = false;
  let hasOther = false;
  for (const f of fences) {
    const nmapFence = isNmap(f);
    if (nmapFence) hasNmap = true;
    for (const line of f.split("\n")) {
      if (/```/.test(line)) continue;
      if (nmapFence && (/nmap/i.test(line) || isNmapOutput(line))) continue; // the nmap invocation + its output
      if (CMD_CUE.test(line)) hasOther = true;
    }
  }
  return hasNmap && !hasOther;
}

function scoreDoc(cleaned: string, brokenMedia: number, nTags: number, nHints: number): number {
  let s = 40;
  if (/^#{1,6}\s/m.test(cleaned)) s += 15;
  const fences = [...cleaned.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]);
  if (fences.some((f) => CMD_CUE.test(f))) s += 25;
  if (nTags || nHints || /&&/.test(cleaned)) s += 20;
  s -= Math.min(10, brokenMedia * 2);
  const total = cleaned.split("\n").length || 1;
  const logLines = fences.reduce((n, f) => n + f.split("\n").length, 0);
  if (logLines / total > 0.6) s -= 10;
  return Math.max(0, Math.min(100, s));
}

const DRAFT_NAME = /\b(need check|wip|todo|draft)\b/i;

export function processDoc(absPath: string, relPath: string, raw: string, config: Config): ProcessedDoc {
  const { body, fm } = parseFrontmatter(raw);
  const inDir = (dirs: string[]) => dirs.some((d) => relPath === d || relPath.startsWith(d + "/"));
  const visibility: Visibility =
    fm.seckb_visibility === "public" || inDir(config.publicSubdirs) ? "public" : "personal";
  const kind: Kind =
    fm.seckb_kind === "textbook" || inDir(config.textbookSubdirs) ? "textbook" : "writeup";
  // frontmatter seckb_domain > path segment (blueteam/, compliance/, redteam/) > default redteam
  const domain: Domain = (DOMAINS as readonly string[]).includes(fm.seckb_domain) ? (fm.seckb_domain as Domain)
    : /(^|\/)blueteam\//.test(relPath) ? "blueteam" : /(^|\/)compliance\//.test(relPath) ? "compliance" : "redteam";

  const { cleaned, tags: bodyTags, brokenMedia } = cleanMarkdown(body, config.tagAliases);
  const tags = [...new Set([...(fm.tags ?? "").replace(/[[\]]/g, "").split(",").map((x) => normalizeTag(x.trim().replace(/^["'#]+|["']$/g, ""), config.tagAliases)), ...bodyTags])].filter(Boolean);
  const hints = chainHints(relPath);

  let status: Status;
  if (fm.seckb_ignore === "true" || raw.length === 0 || meaningfulChars(body) < 80) {
    status = "skipped";
  } else if (DRAFT_NAME.test(basename(relPath)) || (kind === "writeup" && isScanOnly(cleaned))) {
    status = "draft";
  } else {
    status = "active";
  }

  return {
    path: absPath,
    relPath,
    slug: slugify(relPath),
    kind,
    visibility,
    domain,
    sha256: sha256(raw),
    status,
    score: status === "skipped" ? 0 : scoreDoc(cleaned, brokenMedia, tags.length, hints.length),
    brokenMedia,
    tags,
    chainHints: hints,
    cleaned: redact(cleaned),
  };
}

export function scanVault(config: Config): ProcessedDoc[] {
  const fs = require("node:fs");
  const glob = new Glob("**/*.md");
  const docs: ProcessedDoc[] = [];
  for (const rel of glob.scanSync({ cwd: config.vaultDir, onlyFiles: true })) {
    const relPath = rel.replaceAll("\\", "/");
    if (config.ignoreDirs.some((d) => relPath === d || relPath.startsWith(d + "/") || relPath.includes("/" + d + "/"))) continue;
    if (/(^|\/)README\.md$/i.test(relPath)) continue; // directory READMEs are docs about the KB, not cards
    const abs = join(config.vaultDir, relPath);
    docs.push(processDoc(abs, relPath, fs.readFileSync(abs, "utf8"), config));
  }
  return docs;
}

export { relative };
