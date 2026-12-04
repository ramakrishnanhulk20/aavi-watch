#!/bin/sh
# Keeps every process of uid 1000 (Crew, its agents and command jobs) off
# link-local, private and shared address space. Crew's sandbox has no network
# rules of its own, so the host has to enforce this. Loopback stays open
# because the gateway and its engine talk over it.
# Run as root at boot. Safe to run twice: the chain is flushed and refilled,
# and the jump from OUTPUT is added only when it is missing.
set -eu

CHAIN=AAVI_EGRESS
CREW_UID=1000

apply() {
    ipt=$1
    reject=$2
    shift 2

    "$ipt" -N "$CHAIN" 2>/dev/null || true
    "$ipt" -F "$CHAIN"

    for net in "$@"; do
        "$ipt" -A "$CHAIN" -d "$net" -j REJECT --reject-with "$reject"
    done

    if ! "$ipt" -C OUTPUT -m owner --uid-owner "$CREW_UID" -j "$CHAIN" 2>/dev/null; then
        "$ipt" -I OUTPUT 1 -m owner --uid-owner "$CREW_UID" -j "$CHAIN"
    fi
}

apply iptables icmp-admin-prohibited \
    169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10

apply ip6tables icmp6-adm-prohibited \
    fe80::/10 fc00::/7
