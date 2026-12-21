---
seckb_domain: redteam
---
# <Box or technique>: <one-line attack chain>

#recon/<service> #foothold/<technique> #privesc/<technique>

## Recon
Ports, versions and the fingerprint that pointed at the bug (these become triggers).
```bash
nmap -sCV -p<PORTS> <TARGET_IP>
```

## Foothold
Why it works in one or two sentences, then the command template.
```bash
curl -s "http://<TARGET_IP>/<path>?<param>=<payload>"
```

## Privesc
The misconfiguration, then the escalation command. Use <USER>, <PASS>, <HASH>, never real credentials.
