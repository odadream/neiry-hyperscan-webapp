/**
 * sdk-runner.ts — Run SDK ctypes Test on PC
 * ==========================================
 * Executes Python SDK test, ensures no competing BLE processes.
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/sdk-runner.ts --script sdk_ctypes_v3.py
 *   npx tsx src/tools/opi-sniffer/sdk-runner.ts --script sdk_ctypes_no_cardio.py
 */

import { execSync, spawn } from "child_process";
import * as path from "path";
import * as fs from "fs";

const SDK_DIR =
  "D:\\YandexDisk\\_ODA2\\Software\\LAB Neiry\\Capsule v2.0.40\\CapsuleAPI\\Windows\\Capsule Python\\CapsuleClientPython";

function killCompetingProcesses() {
  console.log("[KILL] Stopping competing BLE processes...");
  const targets = ["node", "tsx", "python", "Capsule"];
  for (const name of targets) {
    try {
      execSync(`taskkill /F /IM ${name}.exe 2>NUL`, { timeout: 5000 });
      console.log(`  Killed: ${name}.exe`);
    } catch {
      // not running
    }
  }
  // Extra wait for BLE stack cleanup
  console.log("[WAIT] 3s for BLE stack cleanup...");
  execSync("powershell -Command Start-Sleep -Seconds 3");
}

function getScript(): string {
  const idx = process.argv.indexOf("--script");
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return "sdk_ctypes_v3.py";
}

function main() {
  const script = getScript();
  const scriptPath = path.join(SDK_DIR, script);

  console.log("=".repeat(60));
  console.log("  SDK ctypes Test Runner");
  console.log("=".repeat(60));
  console.log(`  Script: ${script}`);
  console.log(`  Dir:    ${SDK_DIR}`);

  if (!fs.existsSync(scriptPath)) {
    console.error(`ERROR: Script not found: ${scriptPath}`);
    process.exit(1);
  }

  killCompetingProcesses();

  console.log("[RUN] Starting SDK test...");
  console.log("-".repeat(60));

  const child = spawn("python", [scriptPath], {
    cwd: SDK_DIR,
    stdio: "inherit",
    shell: true,
  });

  child.on("close", (code) => {
    console.log("-".repeat(60));
    console.log(`[DONE] SDK test exited with code ${code}`);
    process.exit(code ?? 0);
  });

  child.on("error", (err) => {
    console.error(`[ERROR] ${err.message}`);
    process.exit(1);
  });
}

main();
