// Does not cover: running systemd, the minting script itself, or the wording of the prose in ops/README.md.
// Checks that the timer period, the service command and the README install, rotate and stop steps stay in place.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const opsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "ops");
const read = (name: string): string => readFileSync(join(opsDir, name), "utf8");

describe("aavi-bot-token.timer", () => {
  const timer = read("aavi-bot-token.timer");

  it("runs every 30 minutes after the previous run", () => {
    expect(timer).toMatch(/^OnUnitActiveSec=30min$/m);
  });

  it("starts on boot and installs under timers.target", () => {
    expect(timer).toMatch(/^OnBootSec=\S+$/m);
    expect(timer).toMatch(/^WantedBy=timers\.target$/m);
  });
});

describe("aavi-bot-token.service", () => {
  const service = read("aavi-bot-token.service");

  it("runs mint-token.mjs with Node as a one-shot unit", () => {
    expect(service).toMatch(/^Type=oneshot$/m);
    expect(service).toMatch(/^ExecStart=\/usr\/local\/bin\/node \/opt\/aavi-bot\/mint-token\.mjs$/m);
  });
});

describe("aavi-census-push.service (Requirements 9.9, 10.1, 10.4)", () => {
  const service = readFileSync(join(opsDir, "census-push", "aavi-census-push.service"), "utf8");
  const lines = service.split(/\r?\n/).map((l) => l.trim());

  it("stages the two files as root before the push", () => {
    const pre = lines.filter((l) => l.startsWith("ExecStartPre="));
    expect(pre).toEqual([
      "ExecStartPre=+/usr/bin/python3 -I /opt/aavi-census/stage-census.py --tree /home/ubuntu/.kiro/crew/apps/aavi-watch/data --owner-uid 1000 --staging /var/lib/aavi-census/staging --staging-uid 0 --group aavi-census",
    ]);
  });

  it("pushes from the staging folder and expects root as owner", () => {
    expect(lines).toContain(
      "ExecStart=/usr/local/bin/node /opt/aavi-census/census-push.mjs --data /var/lib/aavi-census/staging --owner-uid 0",
    );
  });

  it("hides /home and still runs as aavi-census", () => {
    expect(lines).toContain("ProtectHome=yes");
    expect(lines).not.toContain("ProtectHome=read-only");
    expect(lines.filter((l) => l === "User=aavi-census")).toHaveLength(1);
  });
});

describe("ops/README.md", () => {
  const readme = read("README.md");

  it("names the install commands", () => {
    expect(readme).toContain("systemctl daemon-reload");
    expect(readme).toContain("systemctl enable --now aavi-bot-token.timer");
    expect(readme).toContain("sh ops/census-push/root-copy.sh");
    expect(readme).not.toContain("install -m 0755 ops/mint-token.mjs");
    expect(readme).not.toContain("install -m 0644 ops/aavi-bot-token.service");
    expect(readme).not.toContain("install -m 0644 ops/aavi-bot-token.timer");
  });

  it("names the file modes", () => {
    expect(readme).toMatch(/`\/etc\/aavi-bot\/app\.pem` \| root:root \| 0600/);
    expect(readme).toMatch(/`\/run\/aavi-bot\/token` \| root:ubuntu \| 0640/);
    expect(readme).toMatch(/`\/opt\/aavi-bot\/mint-token\.mjs` \| root:root \| 0755/);
    expect(readme).toMatch(/aavi-bot-token\.timer` \| root:root \| 0644/);
  });

  it("names the rotate steps", () => {
    expect(readme).toContain("## Rotate the pass");
    expect(readme).toContain("systemctl start aavi-bot-token.service");
    expect(readme).toContain("mint-token: ok");
  });

  it("names the agent file after the declared agent name", () => {
    expect(readme).toContain("/home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json");
    expect(readme).not.toContain("aavi-watch--onboarder.json");
  });

  it("names the stop steps", () => {
    expect(readme).toContain("## Stop the pass");
    expect(readme).toContain("systemctl disable --now aavi-bot-token.timer");
    expect(readme).toContain("rm -f /run/aavi-bot/token /run/aavi-bot/token.expires");
  });
});
