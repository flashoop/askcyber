# SSH hardening baseline and brute-force detection

#hardening/ssh #detection/auth-log #service/ssh

## Hardening
Turn off password and root login so only key-based auth remains, then validate the effective config before reloading the daemon.

```bash
sudo sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo sed -i 's/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T | grep -Ei '^(passwordauthentication|permitrootlogin|pubkeyauthentication) '
```

## Detection
Many `Failed password` or `Invalid user` lines from one source within a few minutes indicate brute force. Count them per source address:

```bash
sudo grep -E 'Failed password|Invalid user' /var/log/auth.log | grep -oE 'from [0-9a-fA-F.:]+' | sort | uniq -c | sort -rn | head
```

## Response
Block the source, then confirm no `Accepted` login followed from the same address before closing the alert. Rotate keys for any account that was targeted.

```bash
sudo ufw deny from <ATTACKER_IP> to any port 22
sudo grep 'Accepted' /var/log/auth.log | grep '<ATTACKER_IP>'
```
