/**
 * opi-capture-stop.ts — Stop BLE Capture & Retrieve Files
 * =========================================================
 * Stops btmon on OrangePi, copies .snoop and .log to local PC.
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/opi-capture-stop.ts --tag sdk_cardio
 */

import { execSync } from "child_process";
import * as path from "path";
import * as fs from "fs";

const OPI_HOST = "orangepi@192.168.88.20";
const SSH_OPTS = "-o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL";
const LOCAL_OUT_DIR = path.join(__dirname, "..", "..", "..", "..", "logs", "ble-captures");

function ssh(cmd: string): string {
  return execSync(`ssh ${SSH_OPTS} ${OPI_HOST} "${cmd}"`, {
    encoding: "utf-8",
    timeout: 15000,
  }).trim();
}

function scp(remotePath: string, localPath: string) {
  execSync(`scp ${SSH_OPTS} ${OPI_HOST}:${remotePath} "${localPath}"`, {
    timeout: 30000,
  });
}

function getTag(): string {
  const idx = process.argv.indexOf("--tag");
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  throw new Error("Usage: npx tsx opi-capture-stop.ts --tag <tag>");
}

function main() {
  const tag = getTag();
  const snoopPath = `/tmp/${tag}.snoop`;
  const logPath = `/tmp/${tag}.log`;

  console.log("=".repeat(60));
  console.log("  Stopping BLE Capture on OrangePi");
  console.log("=".repeat(60));
  console.log(`  Tag: ${tag}`);

  // Stop btmon
  try {
    ssh("sudo -n /usr/bin/pkill -f 'btmon -i hci0' 2>/dev/null; sleep 1");
    console.log("  btmon stopped");
  } catch {
    console.log("  (btmon was not running)");
  }

  // Check file size
  const sizeStr = ssh(`ls -la ${snoopPath} 2>/dev/null | awk '{print $5}' || echo '0'`);
  const size = parseInt(sizeStr);
  console.log(`  Capture size: ${size} bytes (${(size / 1024).toFixed(1)} KB)`);

  if (size < 100) {
    console.error("  WARNING: Capture file is very small — may be empty!");
    const log = ssh(`cat ${logPath} 2>/dev/null || echo '(no log)'`);
    console.error(`  btmon log: ${log}`);
  }

  // Ensure local output dir
  fs.mkdirSync(LOCAL_OUT_DIR, { recursive: true });

  // Copy files
  const localSnoop = path.join(LOCAL_OUT_DIR, `${tag}.snoop`);
  const localLog = path.join(LOCAL_OUT_DIR, `${tag}.log`);

  try {
    scp(snoopPath, localSnoop);
    console.log(`  Copied: ${localSnoop}`);
  } catch (e: any) {
    console.error(`  FAILED to copy .snoop: ${e.message}`);
  }

  try {
    scp(logPath, localLog);
    console.log(`  Copied: ${localLog}`);
  } catch (e: any) {
    console.error(`  FAILED to copy .log: ${e.message}`);
  }

  console.log("=".repeat(60));
  console.log("  Capture STOPPED and retrieved");
  console.log("=".repeat(60));

  // Output metadata
  console.log(`\nCAPTURE_FILES:${JSON.stringify({ tag, localSnoop, localLog, size })}`);
}

main();
