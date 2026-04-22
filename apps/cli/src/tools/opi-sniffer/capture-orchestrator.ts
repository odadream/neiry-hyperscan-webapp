/**
 * capture-orchestrator.ts — Full BLE Capture Orchestrator
 * ========================================================
 * Coordinates OrangePi sniffer + PC SDK test in 3 phases:
 *   1. Start capture on OrangePi
 *   2. Run SDK test on PC
 *   3. Stop capture, retrieve, decode
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/capture-orchestrator.ts --script sdk_ctypes_v3.py --tag sdk_cardio
 */

import { execSync } from "child_process";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TOOLS_DIR = __dirname;

function runTool(name: string, args: string[]): string {
  const cmd = `npx tsx "${path.join(TOOLS_DIR, name)}" ${args.join(" ")}`;
  console.log(`\n[ORCH] >>> ${cmd}`);
  return execSync(cmd, {
    encoding: "utf-8",
    timeout: 120000,
    stdio: "pipe",
  });
}

function getArg(flag: string, defaultVal: string): string {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : defaultVal;
}

function main() {
  const script = getArg("--script", "sdk_ctypes_v3.py");
  const tag = getArg("--tag", "");
  const autoTag = tag || `sdk_${path.basename(script, ".py")}_${Date.now()}`;

  console.log("=".repeat(70));
  console.log("  BLE CAPTURE ORCHESTRATOR");
  console.log("=".repeat(70));
  console.log(`  SDK Script: ${script}`);
  console.log(`  Capture Tag: ${autoTag}`);
  console.log("");

  // === PHASE 1: Setup & Start Capture ===
  console.log("PHASE 1: OrangePi Setup & Capture Start");
  console.log("-".repeat(70));
  runTool("opi-setup.ts", []);
  const startOut = runTool("opi-capture-start.ts", ["--tag", autoTag]);
  console.log(startOut);

  // Small delay to ensure btmon is recording before BLE traffic starts
  console.log("[ORCH] Waiting 2s for sniffer to stabilize...");
  execSync("powershell -Command Start-Sleep -Seconds 2");

  // === PHASE 2: Run SDK Test ===
  console.log("\nPHASE 2: SDK Test on PC");
  console.log("-".repeat(70));
  console.log("[ORCH] >>> WATCH THE DEVICE — RED LED SHOULD TURN ON! <<<");
  const sdkOut = runTool("sdk-runner.ts", ["--script", script]);
  console.log(sdkOut);

  // === PHASE 3: Stop & Retrieve ===
  console.log("\nPHASE 3: Stop Capture & Retrieve Files");
  console.log("-".repeat(70));
  const stopOut = runTool("opi-capture-stop.ts", ["--tag", autoTag]);
  console.log(stopOut);

  // === PHASE 4: Decode ===
  console.log("\nPHASE 4: Decode Capture");
  console.log("-".repeat(70));
  const decodeOut = runTool("opi-decode.ts", ["--tag", autoTag]);
  console.log(decodeOut);

  // === SUMMARY ===
  console.log("\n" + "=".repeat(70));
  console.log("  CAPTURE COMPLETE");
  console.log("=".repeat(70));
  console.log(`  Tag:    ${autoTag}`);
  console.log(`  Script: ${script}`);
  console.log(`  Files in: logs/ble-captures/${autoTag}.*`);
  console.log("");
  console.log("  NEXT STEPS:");
  console.log("  1. Check .txt file for HCI commands");
  console.log("  2. Run baseline capture (no Cardio) for comparison");
  console.log("  3. Diff the two captures to find PPG activation bytes");
  console.log("=".repeat(70));
}

main();
