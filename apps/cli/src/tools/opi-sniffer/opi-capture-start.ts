/**
 * opi-capture-start.ts — Start BLE Capture on OrangePi
 * ======================================================
 * Launches btmon on hci0 in background, returns capture file path.
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/opi-capture-start.ts --tag sdk_cardio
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

function getTag(): string {
  const idx = process.argv.indexOf("--tag");
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  const now = new Date();
  return `capture_${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}_${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;
}

function main() {
  const tag = getTag();
  const snoopPath = `/tmp/${tag}.snoop`;
  const logPath = `/tmp/${tag}.log`;

  console.log("=".repeat(60));
  console.log("  Starting BLE Capture on OrangePi");
  console.log("=".repeat(60));
  console.log(`  Tag:  ${tag}`);
  console.log(`  HCI:  hci0 (USB adapter)`);
  console.log(`  File: ${snoopPath}`);

  // Kill any existing btmon
  try {
    ssh("sudo -n /usr/bin/pkill -f 'btmon -i hci0' 2>/dev/null; sleep 1");
  } catch { /* ignore */ }

  // Start btmon in background
  const startCmd = `nohup sudo btmon -i hci0 -w ${snoopPath} > ${logPath} 2>&1 & sleep 2; echo $!`;
  const pid = ssh(startCmd);

  // Verify it's running
  const running = ssh(`ps -p ${pid} -o comm= 2>/dev/null || echo 'dead'`);
  if (running === "dead") {
    console.error("ERROR: btmon failed to start");
    const log = ssh(`cat ${logPath} 2>/dev/null || echo '(no log)'`);
    console.error(`Log: ${log}`);
    process.exit(1);
  }

  console.log(`  PID:  ${pid}`);
  console.log("  Capture STARTED");
  console.log("=".repeat(60));

  // Output metadata for orchestrator
  console.log(`\nCAPTURE_META:${JSON.stringify({ tag, snoopPath, logPath, pid })}`);
}

main();
