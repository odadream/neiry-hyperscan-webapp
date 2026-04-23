/**
 * ppg-activation-test.ts — Test PPG LED activation via raw ATT Write
 * ================================================================
 * Hypothesis: ATT Write Command to handle 0x004C with value 0x3C000001
 * activates PPG LED (mimics SDK's clCCardio_Create behavior).
 *
 * Usage:
 *   npx tsx src/tools/opi-sniffer/ppg-activation-test.ts
 */

import { createBluetooth } from "webbluetooth";

const SERVICE_UUID = "7e400001-b534-f393-68a9-e50e24dcca95";
const DEVICE_NAME = "Headband";

// The handle and value found in HCI capture (with Cardio)
const PPG_ACTIVATION_HANDLE = 0x004c;
const PPG_ACTIVATION_VALUE = new Uint8Array([0x3c, 0x00, 0x00, 0x01]);

async function main() {
  console.log("=" .repeat(60));
  console.log("  PPG LED Activation Test");
  console.log("=" .repeat(60));
  console.log("  Handle: 0x" + PPG_ACTIVATION_HANDLE.toString(16).toUpperCase());
  console.log("  Value:  " + Array.from(PPG_ACTIVATION_VALUE).map(b => b.toString(16).padStart(2, "0")).join(" "));
  console.log("");

  const bluetooth = createBluetooth();

  console.log("[1/4] Scanning for Headband...");
  const device = await bluetooth.requestDevice({
    filters: [{ name: DEVICE_NAME }],
    optionalServices: [SERVICE_UUID],
  });

  console.log(`  Found: ${device.name}`);

  console.log("[2/4] Connecting...");
  const server = await device.gatt!.connect();
  console.log("  Connected");

  console.log("[3/4] Getting primary service...");
  const service = await server.getPrimaryService(SERVICE_UUID);
  console.log("  Service acquired");

  // Try to write to handle 0x004C
  console.log("[4/4] Sending PPG activation command...");
  console.log("  WATCH THE DEVICE — Did LED turn on?");

  try {
    // Method 1: Try to get characteristic by handle (may not work in webbluetooth)
    // Method 2: Use raw GATT write if available

    // First, discover all characteristics to find handle 0x004C
    const characteristics = await service.getCharacteristics();
    console.log(`  Found ${characteristics.length} characteristics:`);

    for (const char of characteristics) {
      const props = [];
      if (char.properties.read) props.push("read");
      if (char.properties.write) props.push("write");
      if (char.properties.notify) props.push("notify");
      console.log(`    ${char.uuid} [${props.join(", ")}]`);
    }

    // Note: webbluetooth doesn't expose raw handles directly.
    // We need to find the characteristic UUID that maps to handle 0x004C.
    // This might be in a different service or require vendor-specific API.

    console.log("");
    console.log("WARNING: webbluetooth does not support raw handle writes.");
    console.log("Need to find the UUID corresponding to handle 0x004C.");
    console.log("Try using BlueZ/noble on Linux for raw handle access.");

  } catch (e: any) {
    console.error("  Error:", e.message);
  }

  console.log("");
  console.log("[5/4] Disconnecting...");
  await server.disconnect();
  console.log("  Disconnected");
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(1);
});
