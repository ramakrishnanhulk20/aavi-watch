# Server hardening for the Crew host

The Crew host runs Ubuntu 24.04. Kiro Crew 0.13.1 runs there as the system service `kirocrew.service`, as the user `ubuntu` (uid 1000). Crew's sandbox has no network rules of its own, so four settings outside the Crew App close the gaps.

Apply them once, as root, from a separate admin account. Never apply them from the `ubuntu` account. `ubuntu` has no sudo and never logs in, so from the admin account run `sudo -s`. Every command in this file is run as root unless it starts with `sudo -u ubuntu`. The threat model is `docs/security/threat-model.md` in the aavi repo.

| Setting | Invariants upheld |
| --- | --- |
| a. No private or metadata addresses for ubuntu | C24 |
| b. ubuntu cannot become root and has no user bus | C34 |
| c. The sandbox sees the home folder read-only | C34, C35, C47 |
| d. Persistent memory off | C35 |

## a. No private or metadata addresses for ubuntu

Upholds C24.

Every process running as uid 1000 is kept off link-local, private and shared address space. That covers Crew, its agents and its command jobs. The cloud metadata service (169.254.169.254 and fd00:ec2::254) is inside that range. Loopback stays open, because the gateway and its engine use it.

The IPv4 ranges rejected are 169.254.0.0/16, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16 and 100.64.0.0/10. The IPv6 ranges are fe80::/10 and fc00::/7.

Make the source checkout as a fresh clone made by root, in `/opt/aavi-watch-src`, and run the script from there:

```sh
git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

The `chown` and `chmod` commands are there because the scripts refuse any checkout that a user other than root can change. The folder `dist/` is committed, so no build runs as root. A clone takes exactly what is published, while a copy brings whatever the copier's checkout holds, including its `.git` config. Never make the checkout by copying another one, and run neither script from any folder other than `/opt/aavi-watch-src`.

To update later, run these as root:

```sh
git -C /opt/aavi-watch-src pull --ff-only
chown -R root:root /opt/aavi-watch-src
chmod -R go-w /opt/aavi-watch-src
cd /opt/aavi-watch-src
```

Then install. `ops/census-push/root-copy.sh` copies `aavi-egress.sh` to `/usr/local/sbin` and `aavi-egress.service` to `/etc/systemd/system`. It also copies the bot pass files that `ops/README.md` lists. It checks the sources, their parent folders and any existing target first, and refuses with one short line if another user could write any of them. Do not copy the files by hand.

```sh
sh ops/census-push/root-copy.sh
systemctl daemon-reload
systemctl enable --now aavi-egress.service
```

From your root shell, run the three commands below, which go through the long form: the prefix `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin` followed by the full path of the program. The first two commands must fail. The third must answer.

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/curl -m 3 http://169.254.169.254/
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/curl -m 3 http://<a private address on your network>/
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/curl -m 3 -I https://example.com/
```

The rules survive a reboot. The unit runs before `kirocrew.service`, so they are in place before Crew starts.

## b. ubuntu cannot become root and has no user bus

Upholds C34.

Remove the sudo rule for `ubuntu`. On cloud images it is in `/etc/sudoers.d/90-cloud-init-users`. Then take `ubuntu` out of the `sudo` and `lxd` groups:

```sh
rm /etc/sudoers.d/90-cloud-init-users
gpasswd -d ubuntu sudo
gpasswd -d ubuntu lxd
```

From your root shell, run the command below, which goes through the long form. It must fail: sudo prints `sudo: a password is required` and exits 1.

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/sudo -n true
```

Then remove the user bus, so that `systemd-run --user` from inside the sandbox cannot start a process outside it:

```sh
loginctl disable-linger ubuntu
systemctl stop user@1000.service
```

Crew runs as a system service and does not need the user manager.

Never log in to the `ubuntu` account afterwards. A login starts its user manager again.

What this costs: without the user manager, Crew logs that its cgroup ceilings for agent processes are not enforced. The open-file limit still applies.

## c. The sandbox sees the home folder read-only

Upholds C34, C35 and C47.

The sandbox sees /home/ubuntu read-only, and so the app folder and the state folder that holds the fix loop's daily caps and its lease. A short list of folders inside it stays writable: the app's `data` folder, where the census job and the agent write, and the folders that Crew, the agent tools and the onboarding clone need for their own work.

Crew's config belongs to ubuntu. Set the two lists through Crew, from your root shell. Each value is the Base64 text of the list as compact JSON, so that no quote or space reaches the shell:

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config set agent.sandbox_readonly_paths --value-base64=WyIvaG9tZS91YnVudHUiLCIvaG9tZS91YnVudHUvLmtpcm8vY3Jldy9hcHBzL2Fhdmktd2F0Y2giLCIvaG9tZS91YnVudHUvLmFhdmktd2F0Y2gtc3RhdGUiXQ==
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config set agent.sandbox_readonly_exceptions --value-base64=WyIvaG9tZS91YnVudHUvLmtpcm8vY3Jldy9hcHBzL2Fhdmktd2F0Y2gvZGF0YSIsIi9ob21lL3VidW50dS8ua2lyby9zZXNzaW9ucyIsIi9ob21lL3VidW50dS8ua2lyby9zZXNzaW9uLWluZGV4IiwiL2hvbWUvdWJ1bnR1Ly5raXJvL3Nlc3Npb24tbGVhc2VzIiwiL2hvbWUvdWJ1bnR1Ly5raXJvL3Nlc3Npb24tcmVsYXRpb25zaGlwcyIsIi9ob21lL3VidW50dS8ua2lyby9sb2dzIiwiL2hvbWUvdWJ1bnR1Ly5raXJvL21lbW9yaWVzIiwiL2hvbWUvdWJ1bnR1Ly5raXJvL2lkZW50aXRpZXMiLCIvaG9tZS91YnVudHUvLmtpcm8vc2V0dGluZ3MiLCIvaG9tZS91YnVudHUvLmtpcm8vbWF0ZXMiLCIvaG9tZS91YnVudHUvYWF2aS1vbmJvYXJkIiwiL2hvbWUvdWJ1bnR1Ly5ucG0iLCIvaG9tZS91YnVudHUvLmNhY2hlIiwiL2hvbWUvdWJ1bnR1Ly5sb2NhbC9zaGFyZS92aXRlc3QiXQ==
```

Read them back:

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config get agent.sandbox_readonly_paths
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config get agent.sandbox_readonly_exceptions
```

The result looks like this:

```json
{
  "agent": {
    "sandbox_readonly_paths": [
      "/home/ubuntu",
      "/home/ubuntu/.kiro/crew/apps/aavi-watch",
      "/home/ubuntu/.aavi-watch-state"
    ],
    "sandbox_readonly_exceptions": [
      "/home/ubuntu/.kiro/crew/apps/aavi-watch/data",
      "/home/ubuntu/.kiro/sessions",
      "/home/ubuntu/.kiro/session-index",
      "/home/ubuntu/.kiro/session-leases",
      "/home/ubuntu/.kiro/session-relationships",
      "/home/ubuntu/.kiro/logs",
      "/home/ubuntu/.kiro/memories",
      "/home/ubuntu/.kiro/identities",
      "/home/ubuntu/.kiro/settings",
      "/home/ubuntu/.kiro/mates",
      "/home/ubuntu/aavi-onboard",
      "/home/ubuntu/.npm",
      "/home/ubuntu/.cache",
      "/home/ubuntu/.local/share/vitest"
    ]
  }
}
```

Do not edit config.json by hand: Crew 0.13.1 holds an edit made outside Crew for review until it is applied with `config pending apply`.

The list of exceptions does not hold `~/.kiro/crew`. Crew refuses an exception that holds its own guards.

Then restart Crew:

```sh
systemctl restart kirocrew.service
```

Proof. Add a short command job that tries to write one file in each of two sealed places and one in an exception. Pause it, trigger it once, wait for the file in the exception, read the result, and remove the test file and the job:

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron add aavi-sandbox-proof "sandbox proof" --every 3600 --command "touch /home/ubuntu/.aavi-watch-state/proof-sealed /home/ubuntu/proof-home /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open" --no-persistent-session --minimal-context
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron pause <job_id>
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron trigger <job_id>
for i in $(seq 30); do sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/test -e /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open && break; sleep 2; done
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/ls -l /home/ubuntu/.aavi-watch-state/proof-sealed /home/ubuntu/proof-home /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /usr/bin/rm -f /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron remove <job_id>
```

The `cron add` line prints the new job's id after `Added job:`. Put it in place of `<job_id>`. The pause stops the job from running again on its own. Crew still runs a paused job when it is triggered. The loop waits up to 60 seconds for the run, which writes `proof-open` last. Then `ls` must report that `proof-sealed` and `proof-home` do not exist, and must list `proof-open`. The run itself ends as failed, because `touch` exits non-zero when it cannot create a file. That is the expected result. If `proof-open` is still missing after the loop, the job did not run: read `cron list` and do not count the proof as passed. If `proof-sealed` or `proof-home` exists, the setting is not in force: remove the file with the same long form and check the settings again.
## d. Persistent memory off

Upholds C35: fix and onboarding runs read no memory another session left, and the Crew server keeps persistent memory off.

Crew's config belongs to `ubuntu`, so run each Crew command below through the long form from your root shell. Run as root, they would change root's own Crew config instead. `sudo -u` does not start a login session, so it does not bring back the user manager.

```sh
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config set memory.persistence_enabled false
sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew config set memory.writes_enabled false
systemctl restart kirocrew.service
```

No session stores memory or lessons, and none is fed into a new session.
