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

describe("ops/README.md", () => {
  const readme = read("README.md");

  it("names the install commands", () => {
    expect(readme).toContain("systemctl daemon-reload");
    expect(readme).toContain("systemctl enable --now aavi-bot-token.timer");
    expect(readme).toContain("install -m 0755 ops/mint-token.mjs /opt/aavi-bot/mint-token.mjs");
    expect(readme).toContain("install -m 0644 ops/aavi-bot-token.service /etc/systemd/system/aavi-bot-token.service");
    expect(readme).toContain("install -m 0644 ops/aavi-bot-token.timer /etc/systemd/system/aavi-bot-token.timer");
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
    expect(readme).toContain("~/.kiro/agents/aavi-watch--aavi-onboarder.json");
    expect(readme).not.toContain("aavi-watch--onboarder.json");
  });

  it("names the stop steps", () => {
    expect(readme).toContain("## Stop the pass");
    expect(readme).toContain("systemctl disable --now aavi-bot-token.timer");
    expect(readme).toContain("rm -f /run/aavi-bot/token /run/aavi-bot/token.expires");
  });
});
