# Bugfix Requirements Document

## Introduction

On 2 December the census push failed with "refused unreadable" after a Crew restart and an app update. The push runs as the user `aavi-census`. That user reaches the two census files only through ACL entries that `install.sh` sets once. Two events remove their effect. Crew's restart runs chmod on `~/.kiro/crew`, which resets that folder's ACL mask to `---`, so the `x` entry for `aavi-census` stops working. An app update replaces the app folder, which drops the entries on the new folder, its data folder and the two files. Until the Head_Chef runs `install.sh` again, every push fails and no census rows reach the database.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN Crew restarts and chmods `~/.kiro/crew` THEN the system leaves the ACL mask of that folder at `---`, so the `aavi-census` entry is not effective and the push prints "refused unreadable"

1.2 WHEN an app update replaces the app folder THEN the system leaves the new app folder, its data folder and the two census files with no `aavi-census` entry, so the push prints "refused unreadable"

1.3 WHEN the push unit starts after either event THEN the system runs no step that restores access, so the fault stays until someone runs `install.sh` by hand

### Expected Behavior (Correct)

2.1 WHEN the push unit starts after Crew has reset a folder's ACL mask THEN the system SHALL re-apply the `aavi-census` entry with the mask recalculated, so the entry is effective and the push can read the files

2.2 WHEN the push unit starts after an app update has dropped the entries THEN the system SHALL re-apply them, so the push can read the files without a manual install

2.3 WHEN the push unit starts THEN the system SHALL run `/opt/aavi-census/grant-read.sh` as root through `ExecStartPre=+` before the push, and the push itself SHALL still run as `aavi-census` with no added privilege

2.4 WHEN any path the script touches is a symbolic link, or is not owned by `ubuntu` or `root` THEN the system SHALL print one short fixed message with no path, change no ACL, and exit non-zero, so the push does not start

2.5 WHEN `install.sh` grants access THEN the system SHALL do it by calling the installed `grant-read.sh`, so install and every run use the same entries

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the push runs THEN the system SHALL CONTINUE TO run as `aavi-census` with the same `User=`, `Group=`, `CapabilityBoundingSet=`, `NoNewPrivileges=` and every other sandboxing line as today

3.2 WHEN access is granted THEN the system SHALL CONTINUE TO grant only `x` on each folder from `/home/ubuntu` down to the app folder, `x` on the data folder, and `r` on `census.jsonl` and `fields.jsonl`, with no default ACL and no other entry

3.3 WHEN `install.sh` runs as a non-root user, from a folder not owned by root, or with a link at a path it touches THEN the system SHALL CONTINUE TO refuse with its existing short message and change nothing

3.4 WHEN `uninstall.sh` runs THEN the system SHALL CONTINUE TO stop the timer, remove the units, the ACL entries, `/opt/aavi-census` and `/etc/aavi-census`, so `grant-read.sh` is removed with the folder

3.5 WHEN the timer fires THEN the system SHALL CONTINUE TO use the same schedule, and the push SHALL CONTINUE TO read only the two census files and print no path
