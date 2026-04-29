/**
 * opi-setup.ts — OrangePi BLE Sniffer Setup
 * ===========================================
 * Verifies OrangePi readiness: SSH connectivity, hci0 status, passwordless sudo.
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/opi-setup.ts
 */

import { execSync } from "child_process";

const OPI_HOST = "orangepi@192.168.88.20";
const SSH_OPTS = "-o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL";

function ssh(cmd: string): string {
  return execSync(`ssh ${SSH_OPTS} ${OPI_HOST} "${cmd}"`, {
    encoding: "utf-8",
    timeout: 15000,
  }).trim();
}

function check(label: string, fn: () => void) {
  process.stdout.write(`[CHECK] ${label} ... `);
  try {
    fn();
    console.log("OK");
  } catch (e: any) {
    console.log("FAIL");
    console.error(`  ${e.message || e}`);
    process.exit(1);
  }
}

function main() {
  console.log("=".repeat(60));
  console.log("  OrangePi BLE Sniffer Setup");
  console.log("=".repeat(60));

  check("SSH connectivity", () => {
    const out = ssh("whoami");
    if (out !== "orangepi") throw new Error(`Unexpected user: ${out}`);
  });

  check("btmon binary", () => {
    const out = ssh("which btmon");
    if (!out.includes("btmon")) throw new Error("btmon not found");
  });

  check("passwordless sudo for btmon", () => {
    const out = ssh("sudo -n btmon --version 2>&1");
    if (out.includes("password")) throw new Error("sudo requires password");
  });

  check("hci0 (USB BLE adapter)", () => {
    const out = ssh("hciconfig hci0 2>/dev/null | head -1");
    if (!out.includes("hci0")) throw new Error("hci0 not found");
  });

  check("hci0 state", () => {
    const out = ssh("hciconfig hci0 | grep -o 'UP\\|DOWN'");
    console.log(`(${out})`);
    // UP is fine, DOWN is also fine (btmon works with DOWN adapter)
  });

  check("No btmon already running", () => {
    const out = ssh("ps aux | grep '[b]tmon' | wc -l");
    if (parseInt(out) > 0) {
      console.log("(WARNING: btmon already running, will be killed)");
      try {
        ssh("bash -c 'sudo -n /usr/bin/pkill -f btmon; exit 0'");
      } catch {
        // pkill exits 1 if no process found — ignore
      }
    }
  });

  console.log("=".repeat(60));
  console.log("  OrangePi is READY for BLE sniffing");
  console.log("=".repeat(60));
}

main();
