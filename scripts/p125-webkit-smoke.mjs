import { webkit } from 'playwright';
import fs from 'fs';
import path from 'path';

const SNAPDIR = '/tmp/p125-webkit';
const TIMEOUT = 12000; // 12 seconds total
const SAMPLE_INTERVAL = 2000; // sample every 2 seconds

const report = {
  startTime: new Date().toISOString(),
  logs: [],
  errors: [],
  pageErrors: [],
  crashEvent: null,
  networkFailures: [],
  loadPhase: 'starting',
  snapshots: [],
  agentReady: false,
};

const iphone13Landscape = {
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1',
  viewport: { width: 844, height: 390 },
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
};

(async () => {
  const browser = await webkit.launch({ headless: true });

  const context = await browser.newContext({
    ...iphone13Landscape,
  });

  const page = await context.newPage();

  // Capture ALL console messages
  page.on('console', msg => {
    const entry = {
      type: msg.type(),
      text: msg.text(),
      location: msg.location(),
      timestamp: Date.now(),
    };
    report.logs.push(entry);
    if (msg.type() === 'error' || msg.type() === 'warning') {
      console.error(`[${msg.type()}] ${msg.text()}`);
    }
  });

  // Capture page errors (window.onerror)
  page.on('pageerror', error => {
    const entry = {
      message: error.message,
      stack: error.stack,
      timestamp: Date.now(),
    };
    report.pageErrors.push(entry);
    console.error('[pageerror]', error.message);
  });

  // Capture render crash
  page.on('crash', () => {
    report.crashEvent = { timestamp: Date.now(), message: 'Page process crashed' };
    console.error('[CRASH] WebKit process died');
  });

  // Capture network failures
  page.on('requestfailed', request => {
    const entry = {
      url: request.url(),
      failure: request.failure(),
      timestamp: Date.now(),
    };
    // Only log 4xx/5xx, not expected 404s from game server
    if (!request.url().includes('localhost:3000')) {
      report.networkFailures.push(entry);
      console.error('[request failed]', request.url(), request.failure());
    }
  });

  try {
    report.loadPhase = 'navigating';
    console.log('Navigating to http://localhost:9000/');

    await page.goto('http://localhost:9000/', {
      waitUntil: 'domcontentloaded',
      timeout: 10000,
    });

    report.loadPhase = 'domContentLoaded';
    console.log('DOM loaded, starting sample loop...');

    // Sample loop: every 2 seconds for 12 seconds total
    const startTime = Date.now();
    let sampleCount = 0;

    while (Date.now() - startTime < TIMEOUT) {
      await page.waitForTimeout(SAMPLE_INTERVAL);
      sampleCount++;
      const elapsed = Date.now() - startTime;

      // Check for agent ready
      const agentDefined = await page.evaluate(() => typeof window.__SWAYTRACE_AGENT__ !== 'undefined');
      if (agentDefined && !report.agentReady) {
        report.agentReady = true;
        report.loadPhase = 'agentReady';
        console.log(`[t=${elapsed}ms] Agent ready!`);
      }

      // Memory sample (might be undefined in WebKit)
      let memoryUsage = null;
      try {
        memoryUsage = await page.evaluate(() => {
          const perf = window.performance;
          return perf.memory?.usedJSHeapSize ?? null;
        });
      } catch (e) {
        // Expected in WebKit
      }

      // Screenshot
      const snapPath = path.join(SNAPDIR, `snap-${sampleCount}.png`);
      await page.screenshot({ path: snapPath });

      const snapEntry = {
        tick: sampleCount,
        elapsedMs: elapsed,
        agentReady: agentDefined,
        memoryBytes: memoryUsage,
        screenshotPath: snapPath,
      };
      report.snapshots.push(snapEntry);
      console.log(`[t=${elapsed}ms] Snapshot ${sampleCount}: agent=${agentDefined}, memory=${memoryUsage ?? 'N/A'}`);
    }

    report.loadPhase = 'complete';
  } catch (error) {
    report.loadPhase = 'error';
    report.errors.push({
      message: error.message,
      stack: error.stack,
      timestamp: Date.now(),
    });
    console.error('[fatal]', error.message);
  }

  await context.close();
  await browser.close();

  report.endTime = new Date().toISOString();
  console.log('\n=== REPORT ===');
  console.log(JSON.stringify(report, null, 2));
})();
