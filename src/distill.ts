// distill.ts — writeup->tactic-cards (LLM or heuristic) + textbook H2/H3 splitter.
import { z } from "zod";
import { basename } from "node:path";
import { DOMAINS, redact, type Config, type Domain, type ProcessedDoc } from "./clean.ts";

export const CardSchema = z.object({
  id: z.string(),
  docPath: z.string(),
  visibility: z.enum(["personal", "public"]),
  domain: z.enum(DOMAINS),
  phase: z.enum(["recon", "foothold", "auth_bypass", "lateral", "privesc", "evasion",
    "hardening", "detection", "response", "control", "audit_evidence", "concept"]),
  title: z.string().min(4).max(180),
  triggers: z.array(z.string()).max(10),
  ports: z.array(z.number().int()).default([]),
  services: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  summary: z.string().min(15).max(700),
  commands: z.array(z.string()).max(10),
  rawExcerpt: z.string().max(3000),
  score: z.number().int().min(0).max(100),
});
export type Card = z.infer<typeof CardSchema>;

interface Section { level: number; heading: string; content: string }

// Split into heading-delimited sections, never breaking inside a ``` fence.
function sectionize(text: string): Section[] {
  const secs: Section[] = [];
  let cur: Section = { level: 0, heading: "", content: "" };
  let inFence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const h = !inFence && line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (h) {
      if (cur.content.trim() || cur.heading) secs.push(cur);
      cur = { level: h[1].length, heading: h[2].trim(), content: "" };
    } else cur.content += line + "\n";
  }
  if (cur.content.trim() || cur.heading) secs.push(cur);
  return secs.length ? secs : [{ level: 0, heading: "", content: text }];
}

const PHASES: Record<string, RegExp> = {
  recon: /\b(nmap|recon|enumerat|scan|gobuster|ffuf|dirb|port|subdomain)\b/i,
  foothold: /\b(exploit|rce|upload|webshell|reverse shell|sqli|sql injection|lfi|rfi|command injection|cve-|poc)\b/i,
  auth_bypass: /\b(auth|bypass|login|credential|password|hash|crack|hydra|brute|token|jwt)\b/i,
  lateral: /\b(lateral|pivot|tunnel|chisel|proxychains|port.?forward|jump)\b/i,
  privesc: /\b(privesc|privilege|sudo|suid|setuid|root|docker|cron|capabilit|kernel|gtfobins|dirtycow)\b/i,
  evasion: /\b(evasion|obfuscat|av bypass|amsi|defender|disable.?firewall)\b/i,
  hardening: /\b(harden\w*|baseline|cis|patch\w*|least privilege|sysctl|selinux|apparmor|ufw|iptables|mfa|sshd_config|gpo)\b/i,
  detection: /\b(detect\w*|sigma|yara|siem|splunk|kql|spl|alert\w*|ioc|sysmon|auditd|edr|hunt\w*|event ?id)\b/i,
  response: /\b(incident|respon\w*|revok\w*|rotat\w*|contain\w*|eradicat\w*|recover\w*|triage|forensic\w*|isolat\w*|playbook|dfir|timeline)\b/i,
  control: /\b(control|policy|requirement|iso ?27001|nist|soc ?2|pci|gdpr|hipaa|annex|clause|mlps)\b/i,
  audit_evidence: /\b(evidence|audit\w*|attestation|screenshot|sampl\w*|walkthrough|population)\b/i,
};
// Each domain only infers its own phases; "concept" is the shared no-signal fallback.
const DOMAIN_PHASES: Record<Domain, Card["phase"][]> = {
  redteam: ["recon", "foothold", "auth_bypass", "lateral", "privesc", "evasion"],
  blueteam: ["hardening", "detection", "response"],
  compliance: ["control", "audit_evidence"],
};

function inferPhase(text: string, domain: Domain): Card["phase"] {
  let best: Card["phase"] = "concept", n = 0;
  for (const p of DOMAIN_PHASES[domain]) {
    const c = (text.match(new RegExp(PHASES[p], "gi")) || []).length;
    if (c > n) { n = c; best = p; }
  }
  return best;
}

function fences(text: string): string[] {
  return [...text.matchAll(/```[\s\S]*?```/g)].map((m) => m[0]);
}

function extractPorts(text: string): number[] {
  const set = new Set<number>();
  for (const m of text.matchAll(/\b(\d{1,5})\/(?:tcp|udp)\b/gi)) set.add(+m[1]);
  for (const m of text.matchAll(/(?:port|端口)\s*:?\s*(\d{2,5})/gi)) set.add(+m[1]);
  return [...set].filter((p) => p > 0 && p <= 65535).slice(0, 20);
}

const SERVICES = ["ssh", "http", "https", "ftp", "smtp", "pop3", "imap", "mysql", "postgresql", "mssql", "smb", "rdp", "ldap", "dns", "snmp", "redis", "mongodb", "docker", "wordpress", "gitea", "freeswitch", "cassandra", "rsync", "ident", "winrm", "nfs"];

function extractServices(text: string, tags: string[]): string[] {
  const set = new Set<string>();
  for (const t of tags) { const m = t.match(/^service\/(.+)/); if (m) set.add(m[1]); }
  const low = text.toLowerCase();
  for (const s of SERVICES) if (low.includes(s)) set.add(s);
  return [...set].slice(0, 12);
}

function extractCommands(text: string): string[] {
  const cmds = new Set<string>();
  for (const f of fences(text)) {
    for (let line of f.split("\n")) {
      line = line.replace(/^```\w*/, "").replace(/```$/, "").trim();
      line = line.replace(/^[$#]\s+/, "").trim();
      if (!line || line.startsWith("#") || line.startsWith("//")) continue;
      if (/^(sudo|curl|wget|nc|ncat|socat|bash|sh|python\d?|php|perl|ruby|msf\w*|searchsploit|hydra|ffuf|gobuster|sqlmap|ssh|scp|mysql|psql|smbclient|crackmapexec|chmod|chisel|john|hashcat|nmap|impacket|ed|docker|export|cat|ls|id|whoami|sudo -l)\b/i.test(line) || line.includes("&&")) {
        cmds.add(line.slice(0, 300));
      }
      if (cmds.size >= 10) return [...cmds];
    }
  }
  return [...cmds];
}

function clampStr(s: string, min: number, max: number, pad: string): string {
  s = s.trim().slice(0, max);
  while (s.length < min) s = (s + " " + pad).trim();
  return s.slice(0, max);
}

// Strip markdown structure (fences, emphasis, heading hashes, leading list/quote markers)
// but KEEP technical punctuation like - . / : < > so tokens (ident-user-enum, <TARGET_IP>) survive.
function prose(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*#]/g, "")
    .replace(/^\s*[->]+\s*/gm, "")
    .replace(/\[\[|\]\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function distillHeuristic(doc: ProcessedDoc): Card[] {
  const box = basename(doc.relPath).replace(/\.md$/i, "").split("&&")[0].trim();
  let secs = sectionize(doc.cleaned).filter((s) => s.content.trim() || s.heading);
  if (secs.length > 5) {
    // merge trailing sections into 5 buckets
    const merged: Section[] = [];
    const per = Math.ceil(secs.length / 5);
    for (let i = 0; i < secs.length; i += per) {
      const grp = secs.slice(i, i + per);
      merged.push({ level: grp[0].level, heading: grp[0].heading, content: grp.map((g) => (g.heading ? "## " + g.heading + "\n" : "") + g.content).join("\n") });
    }
    secs = merged;
  }
  return secs.slice(0, 5).map((s, i) => {
    const text = (s.heading + "\n" + s.content).trim();
    const cut = s.content.search(/^\*\*(Triggers|Commands)\*\*\s*$/m); // labelled blocks of a writeCardsTree() card copied back into kb/
    const body = cut < 0 ? s.content : s.content.slice(0, cut);
    const cardTriggers = cut < 0 ? [] : [...s.content.slice(cut).split(/^\*\*Commands\*\*/m)[0].matchAll(/^- (.+)$/gm)].map((m) => m[1].trim());
    const triggers = [...new Set([...cardTriggers, ...doc.chainHints, ...doc.tags])].slice(0, 10);
    const title = clampStr(s.heading || prose(body).slice(0, 80) || box + " tactic", 4, 180, box);
    const summary = clampStr(prose(body).slice(0, 700) || title, 15, 700, box + " writeup");
    return CardSchema.parse({
      id: `${doc.slug}#${i}`,
      docPath: doc.relPath,
      visibility: doc.visibility,
      domain: doc.domain,
      phase: inferPhase(text, doc.domain),
      title,
      triggers,
      ports: extractPorts(text),
      services: extractServices(text, doc.tags),
      tags: doc.tags,
      summary,
      commands: extractCommands(text),
      rawExcerpt: s.content.trim().slice(0, 3000),
      score: doc.score,
    });
  });
}

export function distillTextbook(doc: ProcessedDoc): Card[] {
  const book = basename(doc.relPath).replace(/\.md$/i, "");
  const secs = sectionize(doc.cleaned);
  let h1 = book, h2 = "";
  const out: Card[] = [];
  let idx = 0;
  for (const s of secs) {
    if (s.level === 1) { h1 = s.heading; continue; }
    if (s.level <= 1 && !s.heading) continue;
    if (s.level === 2) h2 = s.heading;
    const crumbParts = [book, h1, s.level >= 3 ? h2 : "", s.heading].filter((p, i, a) => p && a.indexOf(p) === i);
    const crumb = `[${crumbParts.join(" > ")}] `;
    const title = clampStr(crumb + s.heading, 4, 180, book);
    const summary = clampStr(prose(s.content).slice(0, 700) || s.heading, 15, 700, book);
    out.push(CardSchema.parse({
      id: `${doc.slug}#${idx++}`,
      docPath: doc.relPath,
      visibility: doc.visibility,
      domain: doc.domain,
      phase: "concept",
      title,
      triggers: doc.tags.slice(0, 10),
      ports: extractPorts(s.content),
      services: extractServices(s.content, doc.tags),
      tags: doc.tags,
      summary,
      commands: extractCommands(s.content),
      rawExcerpt: s.content.trim().slice(0, 3000),
      score: doc.score,
    }));
  }
  return out.length ? out : distillHeuristic(doc);
}

const AGENT_READY =
  "Preserve EXACT ports, software versions, CLI flags, SQL syntax, file paths, and bilingual CN/EN keywords. " +
  "Agent-ready rules: (1) generalize lab usernames, cracked passwords and raw hashes into <USER>, <PASS>, <HASH>; never output a real credential pair such as name:password. " +
  "(2) commands[] holds ONLY executable command templates or verification commands, never raw /etc/passwd lines, logs or tool output; put fingerprints and indicators in triggers[]. " +
  'Reply with a single JSON object and nothing else: {"cards":[{"phase","title","triggers":[],"ports":[],"services":[],"tags":[],"summary","commands":[],"rawExcerpt"}]}. phase is one of ';
const LLM_SYS: Record<Domain, string> = {
  redteam: "You distill offensive-security CTF/lab writeups into 1-5 atomic, self-contained tactic cards. ",
  blueteam: "You distill defensive-security notes (hardening, detection engineering, incident response) into 1-5 atomic, self-contained defense cards; commands[] are hardening steps, detection queries (Sigma/KQL/SPL) or verification checks. ",
  compliance: "You distill security-compliance notes into 1-5 atomic, self-contained control cards; name framework control IDs (ISO 27001, NIST 800-53, SOC 2, PCI DSS, MLPS) in tags[], and commands[] are checks an auditor can run to collect evidence. ",
};

// OpenCode Go, Anthropic Messages route: POST {baseUrl}/v1/messages, Bearer auth. Go also requires a
// custom user agent and a stable per-conversation x-opencode-session (one conversation per doc).
async function callLLM(doc: ProcessedDoc, config: Config, key: string): Promise<Card[]> {
  const res = await fetch(config.llm.baseUrl.replace(/\/$/, "") + "/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${key}`,
      "anthropic-version": "2023-06-01",
      "user-agent": "seckb/0.1",
      "x-opencode-session": `seckb-${doc.sha256.slice(0, 16)}`,
    },
    signal: AbortSignal.timeout(300_000),
    body: JSON.stringify({
      model: config.llm.model,
      max_tokens: 16000,
      system: LLM_SYS[doc.domain] + AGENT_READY + [...DOMAIN_PHASES[doc.domain], "concept"].join("|") + ".",
      messages: [{ role: "user", content: `File: ${doc.relPath}\nChain hints: ${doc.chainHints.join(" | ")}\nTags: ${doc.tags.join(", ")}\n\n${doc.cleaned.slice(0, 12000)}` }],
    }),
  });
  if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as any;
  if (data.stop_reason === "refusal") throw new Error("LLM refused");
  // No JSON mode on Messages: join the text blocks (skipping thinking) and take the outermost {...}.
  const text = (data.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  const s = text.indexOf("{"), e = text.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error(`no JSON in LLM reply (stop_reason=${data.stop_reason})`);
  const parsed = JSON.parse(text.slice(s, e + 1));
  const raw: any[] = parsed.cards ?? parsed.tactics ?? [];
  if (!raw.length) throw new Error("LLM returned no cards");
  const r = (x: unknown) => redact(String(x ?? "")); // the model can echo IPs/keys back: redact its output too
  return raw.slice(0, 5).map((c, i) => {
    const title = clampStr(r(c.title), 4, 180, doc.slug), summary = clampStr(r(c.summary), 15, 700, doc.slug);
    return CardSchema.parse({
      id: `${doc.slug}#${i}`,
      docPath: doc.relPath,
      visibility: doc.visibility,
      domain: doc.domain,
      phase: [...DOMAIN_PHASES[doc.domain], "concept"].includes(c.phase) ? c.phase : inferPhase(title + " " + summary, doc.domain),
      title,
      triggers: (c.triggers ?? []).slice(0, 10).map(r),
      ports: (c.ports ?? []).map(Number).filter(Number.isInteger),
      services: (c.services ?? []).map(String),
      tags: [...new Set([...(c.tags ?? []).map(String), ...doc.tags])].slice(0, 20),
      summary,
      commands: (c.commands ?? []).slice(0, 10).map((x: any) => r(x).slice(0, 300)),
      rawExcerpt: r(c.rawExcerpt).slice(0, 3000),
      score: doc.score,
    });
  });
}

export type DistillMode = "llm" | "heuristic";

export async function distillDoc(doc: ProcessedDoc, config: Config, mode: DistillMode): Promise<Card[]> {
  if (doc.status !== "active") return [];
  if (doc.kind === "textbook") return distillTextbook(doc);
  const key = process.env.SECKB_LLM_API_KEY;
  if (mode === "llm" && key) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await callLLM(doc, config, key); } catch (e) { if (attempt) console.error(`distill fallback (${doc.relPath}):`, (e as Error).message); }
    }
  }
  return distillHeuristic(doc);
}

export function saveDistilled(dataDir: string, slug: string, cards: Card[]): void {
  const fs = require("node:fs");
  const dir = dataDir + "/distilled";
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/${slug}.json`, JSON.stringify(cards, null, 2));
}

export function removeDistilled(dataDir: string, slug: string): void {
  try { require("node:fs").rmSync(`${dataDir}/distilled/${slug}.json`); } catch {}
}
