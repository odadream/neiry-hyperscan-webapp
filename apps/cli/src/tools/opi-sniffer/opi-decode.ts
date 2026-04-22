/**
 * opi-decode.ts — Decode .snoop to Human-Readable Text
 * ======================================================
 * Runs btmon decode on OrangePi (faster, already has btmon)
 * or locally if btmon is available on Windows.
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/opi-decode.ts --tag sdk_cardio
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
    timeout: 60000,
  }).trim();
}

function scp(remotePath: string, localPath: string) {
  execSync(`scp ${SSH_OPTS} ${OPI_HOST}:${remotePath} "${localPath}"`, {
    timeout: 60000,
  });
}

function getTag(): string {
  const idx = process.argv.indexOf("--tag");
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  throw new Error("Usage: npx tsx opi-decode.ts --tag <tag>");
}

function main() {
  const tag = getTag();
  const snoopPath = `/tmp/${tag}.snoop`;
  const txtPath = `/tmp/${tag}.txt`;
  const localSnoop = path.join(LOCAL_OUT_DIR, `${tag}.snoop`);
  const localTxt = path.join(LOCAL_OUT_DIR, `${tag}.txt`);

  console.log("=".repeat(60));
  console.log("  Decoding BLE Capture");
  console.log("=".repeat(60));
  console.log(`  Tag: ${tag}`);

  // Ensure local snoop exists
  if (!fs.existsSync(localSnoop)) {
    console.log("  Local .snoop not found, copying from OrangePi...");
    scp(snoopPath, localSnoop);
  }

  // Decode on OrangePi (btmon is there and fast)
  console.log("  Running btmon decode on OrangePi...");
  try {
    ssh(`sudo btmon -r ${snoopPath} > ${txtPath} 2>&1`);
    console.log("  Decode complete");
  } catch (e: any) {
    console.error(`  Decode failed: ${e.message}`);
    process.exit(1);
  }

  // Copy decoded text back
  console.log("  Copying decoded text to PC...");
  scp(txtPath, localTxt);
  console.log(`  Saved: ${localTxt}`);

  // Show first 50 lines
  const lines = fs.readFileSync(localTxt, "utf-8").split("\n");
  console.log(`\n  Total lines: ${lines.length}`);
  console.log("  First 50 lines:");
  console.log("-".repeat(60));
  lines.slice(0, 50).forEach((l) => console.log("  " + l));
  if (lines.length > 50) {
    console.log(`  ... (${lines.length - 50} more lines)`);
  }

  console.log("=".repeat(60));
}

main();
