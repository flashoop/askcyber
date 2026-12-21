# Contributing to SecKB

SecKB is a knowledge base of short, reusable security notes in three domains. Every note under
`kb/Public/` is published to the public read-only search, so treat a pull request as publishing.

## Where a note goes

| Folder | Domain | Content |
| :--- | :--- | :--- |
| `kb/Public/redteam/` | `redteam` | Attack techniques, lab/CTF write-ups, exploitation and privesc chains |
| `kb/Public/blueteam/` | `blueteam` | Hardening baselines, detection rules and queries, incident response |
| `kb/Public/compliance/` | `compliance` | Framework controls and the audit evidence that proves them |
| `kb/Private/` | any | Your own notes. Git-ignored and never published; keep them on your machine only |

- The folder sets the domain. Frontmatter `seckb_domain: redteam | blueteam | compliance` overrides it.
- Notes outside a domain folder default to `redteam`.
- `README.md` files are skipped by the indexer, so use them to describe a folder.
- Start from the matching template in `templates/` (`redteam.md`, `blueteam.md`, `compliance.md`).
- One technique, control or detection per note, with a `#` heading and at least one command block.

## Content rules (pull requests that break these are closed)

1. **No copyrighted books or standards.** Do not paste chapters, pages or long passages from books,
   paid courses or standard texts (ISO, PCI DSS and similar). Summarize in your own words and cite
   the control ID or the source title instead.
2. **No real secrets or client data.** No private keys, API keys, tokens, passwords, hashes, real
   client names, hostnames or IP addresses. Use placeholders: `<TARGET_IP>`, `<ATTACKER_IP>`,
   `<USER>`, `<PASS>`, `<HASH>`. CI fails the build if any `kb/Public/**/*.md` contains a PEM
   private-key header, an `AKIA…` AWS key id or an `sk-…` token.
3. **No broken local image embeds.** Obsidian embeds such as `![[Pasted image 2024….png]]` point to
   files that are not in the repo; the indexer strips them and lowers the note's quality score.
   Describe what the screenshot showed in text, or put the command and its key output in a code block.
4. **Lab content only for redteam.** Write-ups must come from labs, CTFs or authorized engagements,
   with targets generalized.

## Before you open a pull request

```bash
bun install
bun test
bun run typecheck
bun run src/cli.ts audit   # your note should be "active"; check data/quality-report.json if not
```

The same checks, plus the secret scan, run in CI on every pull request.

## License

Code is MIT. By contributing to `kb/Public/` you agree to license your notes under CC BY-SA 4.0
(see `LICENSE`).
