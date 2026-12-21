---
seckb_domain: blueteam
---
# <Threat or technique>: <hardening / detection / response>

#hardening/<area> #detection/<log-source> #response/<playbook>

## Hardening
The setting to change and why, then the command that applies it and the one that verifies it.
```bash
sudo <apply-command>
sudo <verify-command>
```

## Detection
Log source, the fingerprint to look for, and a query (Sigma, KQL, SPL or grep) with placeholders.
```bash
sudo grep -E '<pattern>' /var/log/<source>.log
```

## Response
Containment, eradication and recovery steps, then how to confirm the host is clean.
