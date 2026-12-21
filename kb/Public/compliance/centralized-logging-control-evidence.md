# Centralized logging: control and audit evidence

#control/iso27001-a8.15 #control/nist-au-2 #audit_evidence/logging

## Control
Security-relevant events (authentication, privilege use, configuration changes) are logged on every in-scope host, forwarded to a central store that the host admins cannot alter, and kept for the retention period set in policy. Maps to ISO/IEC 27001:2022 Annex A 8.15 and NIST SP 800-53 AU-2 / AU-9.

## Evidence to collect
- The logging policy section that names the event types and the retention period.
- A config export showing log forwarding is enabled on a sample of in-scope hosts.
- Query output from the central store proving recent events arrive from each sampled host.

## Verification commands
Run on each sampled host and attach the output to the audit evidence folder:

```bash
sudo systemctl is-active auditd rsyslog
sudo auditctl -s
sudo grep -R '^\*\.\*\s*@@' /etc/rsyslog.conf /etc/rsyslog.d/
sudo journalctl -u ssh --since "-1h" --no-pager | tail -5
```
