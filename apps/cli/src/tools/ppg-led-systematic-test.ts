#!/usr/bin/env node
/**
 * PPG LED Systematic Test — exhaustive search for PPG activation
 * Tests ALL combinations of settings bytes and command sequences.
 * User watches device and reports red LED status after each test.
 * 
 * Usage: npx tsx src/tools/ppg-led-systematic-test.ts
 * 
 * Output: logs/ppg-led-test-<timestamp>.jsonl — one line per test result
 */

import { Bluetooth } from 'webbluetooth';
import { mkdirSync, existsSync, createWriteStream, WriteStream } from 'fs';
import { join, dirname } from 'path';

const SERVICE = '7e400001-b534-f393-68a9-e50e24dcca95';
const CHAR_WRITE = '7e400003-b534-f393-68a9-e50e24dcca95';

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

function askUser(prompt: string): Promise<string> {
  return new Promise(resolve => {
    const readline = require('readline');
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout
    });
    rl.question(prompt, (answer: string) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

function nowUs(): number {
  return performance.now() * 1000;
}

interface TestResult {
  testId: number;
  name: string;
  settingsBytes: number[];
  commands: string[];
  ledOn: boolean | null;
  packets0x0007: number;
  packets0x0008: number;
  timestamp: string;
}

// Build all test cases
function buildTestCases(): { name: string; settingsBytes: number[]; commands: number[] }[] {
  const base = [0x08, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01];
  const tests: { name: string; settingsBytes: number[]; commands: number[] }[] = [];

  // Group 1: Last byte variations (14-byte settings)
  for (const lastByte of [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f]) {
    tests.push({
      name: `Settings last byte = 0x${lastByte.toString(16).padStart(2, '0')}`,
      settingsBytes: [...base, lastByte],
      commands: [0x01, 0x02, 0x03]
    });
  }

  // Group 2: Byte 11 variations (channel config?)
  for (const b11 of [0x01, 0x03, 0x05, 0x07]) {
    const s = [...base];
    s[10] = b11;
    tests.push({
      name: `Settings byte[11] = 0x${b11.toString(16)}`,
      settingsBytes: [...s, 0x01],
      commands: [0x01, 0x02, 0x03]
    });
  }

  // Group 3: Extra commands after start
  tests.push({
    name: 'Standard + 0x05 (MEMS cmd)',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x03, 0x05]
  });
  tests.push({
    name: 'Standard + 0x07 (PPG cmd)',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x03, 0x07]
  });
  tests.push({
    name: 'Standard + 0x05 + 0x07',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x03, 0x05, 0x07]
  });

  // Group 4: Commands BEFORE start
  tests.push({
    name: '0x05 before 0x03',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x05, 0x03]
  });
  tests.push({
    name: '0x07 before 0x03',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x07, 0x03]
  });

  // Group 5: No signal, only MEMS/PPG
  tests.push({
    name: 'Only 0x05 (no 0x03)',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x05]
  });
  tests.push({
    name: 'Only 0x07 (no 0x03)',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x02, 0x07]
  });

  // Group 6: Power down then direct command
  tests.push({
    name: '0x07 right after 0x01',
    settingsBytes: [...base, 0x01],
    commands: [0x01, 0x07, 0x02, 0x03]
  });

  // Group 7: Settings with 0x05/0x07 embedded in different positions
  tests.push({
    name: 'Settings byte[1]=0x05',
    settingsBytes: [0x08, 0x05, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01],
    commands: [0x01, 0x02, 0x03]
  });
  tests.push({
    name: 'Settings byte[1]=0x07',
    settingsBytes: [0x08, 0x07, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x03, 0x01, 0x01, 0x01, 0x01, 0x01],
    commands: [0x01, 0x02, 0x03]
  });

  return tests;
}

async function runTest(
  testId: number,
  testCase: { name: string; settingsBytes: number[]; commands: number[] },
  stream: WriteStream
): Promise<TestResult> {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`TEST #${testId + 1}/${testCases.length}: ${testCase.name}`);
  console.log(`Settings: ${testCase.settingsBytes.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' ')}`);
  console.log(`Commands: ${testCase.commands.map(c => '0x' + c.toString(16).padStart(2, '0')).join(' → ')}`);
  console.log(`${'='.repeat(60)}`);
  console.log('👁️  WATCH THE DEVICE FOR RED LED!');
  console.log('⏳ Collecting for 5 seconds...\n');

  const bt = new Bluetooth({ scanTime: 10 });
  
  // Try to find device - may need to wait if it was just disconnected
  let device;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      device = await bt.requestDevice({
        filters: [{ namePrefix: 'Headband' }],
        optionalServices: [SERVICE],
      });
      break;
    } catch (e) {
      if (attempt < 2) {
        console.log(`  Scan attempt ${attempt + 1} failed, retrying in 2s...`);
        await sleep(2000);
      } else {
        throw e;
      }
    }
  }

  const gatt = await device.gatt.connect();
  const service = await gatt.getPrimaryService(SERVICE);
  const chars = await service.getCharacteristics();
  const writeChar = chars.find(c => c.properties.write);
  const notifyChars = chars.filter(c => c.properties.notify);

  // Subscribe to 0x0007 and 0x0008
  const counts = { '7': 0, '8': 0 };
  for (const ch of notifyChars) {
    const suffix = ch.uuid.split('-')[0].slice(-1);
    if (suffix !== '7' && suffix !== '8') continue;
    await ch.startNotifications();
    ch.addEventListener('characteristicvaluechanged', () => {
      counts[suffix as '7' | '8']++;
    });
  }

  // Send power down
  await writeChar!.writeValueWithResponse(new Uint8Array([0x01]).buffer as ArrayBuffer);
  await sleep(1200);

  // Send idle
  await writeChar!.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await sleep(50);

  // Send settings
  await writeChar!.writeValueWithResponse(new Uint8Array(testCase.settingsBytes).buffer as ArrayBuffer);
  await sleep(50);

  // Send command sequence
  for (const cmd of testCase.commands) {
    await writeChar!.writeValueWithResponse(new Uint8Array([cmd]).buffer as ArrayBuffer);
    if (cmd !== testCase.commands[testCase.commands.length - 1]) {
      await sleep(50);
    }
  }

  // Collect for 5 seconds
  await sleep(5000);

  // Stop
  await writeChar!.writeValueWithResponse(new Uint8Array([0x02]).buffer as ArrayBuffer);
  await gatt.disconnect();

  const result: TestResult = {
    testId,
    name: testCase.name,
    settingsBytes: testCase.settingsBytes,
    commands: testCase.commands.map(c => '0x' + c.toString(16).padStart(2, '0')),
    ledOn: null, // User fills this in
    packets0x0007: counts['7'],
    packets0x0008: counts['8'],
    timestamp: new Date().toISOString(),
  };

  console.log(`\n📊 RESULTS:`);
  console.log(`  0x0007 packets: ${counts['7']}`);
  console.log(`  0x0008 packets: ${counts['8']}`);
  console.log(`\n📝 USER INPUT REQUIRED:`);
  
  // Ask user for LED status
  const ledOn = await askUser('Did the RED LED turn on? (y/n): ');
  result.ledOn = ledOn === 'y' || ledOn === 'yes';
  
  console.log(`  LED status recorded: ${result.ledOn ? 'ON' : 'OFF'}`);
  console.log();

  // Write result (with ledOn)
  stream.write(JSON.stringify(result) + '\n');

  return result;
}

async function main() {
  const testCases = buildTestCases();
  
  console.log('🔬 PPG LED Systematic Test');
  console.log(`Total tests: ${testCases.length}`);
  console.log('');
  console.log('INSTRUCTIONS:');
  console.log('1. Watch the Headband device for RED LED on each test');
  console.log('2. After each test, report: did the LED turn on? (y/n)');
  console.log('3. The script will pause between tests for your input');
  console.log('4. Press Ctrl+C at any time to stop');
  console.log('');

  // Setup log file
  const logDir = join(process.cwd(), 'logs');
  if (!existsSync(logDir)) mkdirSync(logDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logFile = join(logDir, `ppg-led-test-${timestamp}.jsonl`);
  const stream = createWriteStream(logFile);

  stream.write(JSON.stringify({
    event: 'start',
    totalTests: testCases.length,
    timestamp: new Date().toISOString(),
  }) + '\n');

  console.log(`📁 Logging to: ${logFile}\n`);

  for (let i = 0; i < testCases.length; i++) {
    try {
      await runTest(i, testCases[i], stream);
      
      // Pause between tests to let device settle
      if (i < testCases.length - 1) {
        console.log(`⏸️  Waiting 3 seconds before next test...`);
        await sleep(3000);
      }
    } catch (e) {
      console.error(`Test #${i + 1} failed:`, e);
      stream.write(JSON.stringify({
        event: 'error',
        testId: i,
        error: String(e),
        timestamp: new Date().toISOString(),
      }) + '\n');
    }
  }

  stream.write(JSON.stringify({
    event: 'complete',
    timestamp: new Date().toISOString(),
  }) + '\n');

  stream.end();
  console.log(`\n✅ All tests complete! Results saved to: ${logFile}`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
