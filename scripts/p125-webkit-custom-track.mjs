import { webkit } from 'playwright';
import fs from 'fs';
import path from 'path';

const SNAPDIR = '/tmp/p125-webkit-custom';
const TIMEOUT = 15000; // 15 seconds for custom track test
const SAMPLE_INTERVAL = 2000;

const report = {
  startTime: new Date().toISOString(),
  phase: 'init',
  logs: [],
  pageErrors: [],
  crashEvent: null,
  snapshots: [],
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
  const context = await browser.newContext(iphone13Landscape);
  const page = await context.newPage();

  page.on('console', msg => {
    const entry = {
      type: msg.type(),
      text: msg.text(),
      timestamp: Date.now(),
    };
    report.logs.push(entry);
    if (msg.type() === 'error') {
      console.error(`[console.${msg.type()}] ${msg.text()}`);
    }
  });

  page.on('pageerror', error => {
    const entry = {
      message: error.message,
      stack: error.stack,
      timestamp: Date.now(),
    };
    report.pageErrors.push(entry);
    console.error('[pageerror]', error.message);
  });

  page.on('crash', () => {
    report.crashEvent = { timestamp: Date.now() };
    console.error('[CRASH] WebKit process died');
  });

  try {
    report.phase = 'navigate';
    console.log('Navigating to http://localhost:9000/');
    await page.goto('http://localhost:9000/', { waitUntil: 'domcontentloaded', timeout: 10000 });

    report.phase = 'waitForAgent';
    // Wait up to 3 seconds for agent to be ready
    await page.waitForFunction(() => typeof window.__SWAYTRACE_AGENT__ !== 'undefined', { timeout: 3000 });
    console.log('Agent ready');

    report.phase = 'enterBuildMode';
    await page.evaluate(() => {
      window.__SWAYTRACE_AGENT__.enterBuildMode();
    });
    console.log('Entered build mode');

    report.phase = 'loadCustomBundle';
    // Create a minimal starfield-type bundle with procedural generation
    const bundle = {
      version: 1,
      id: 'p125test_starfield',
      name: 'P125 Starfield Test',
      mapSize: { width: 5000, height: 4000 },
      background: 'starfield',
      centerPath: [
        { id: 'n1', x: 100, y: 100, type: 'smooth', layer: 0 },
        { id: 'n2', x: 200, y: 150, type: 'smooth', layer: 0 },
        { id: 'n3', x: 300, y: 100, type: 'smooth', layer: 0 },
        { id: 'n4', x: 400, y: 200, type: 'smooth', layer: 0 },
      ],
      defaultWidth: 50,
      widthProfile: [1, 1, 1, 1],
      resampleN: 256,
      applyAutoShrink: true,
      derived: {
        bounds: [[[100, 100], [200, 150], [300, 100], [400, 200]]],
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await page.evaluate((b) => {
      window.__SWAYTRACE_AGENT__.loadCustomBundle(b);
    }, bundle);
    console.log('Custom bundle loaded');

    report.phase = 'sampling';
    const startTime = Date.now();
    let sampleCount = 0;

    while (Date.now() - startTime < TIMEOUT) {
      await page.waitForTimeout(SAMPLE_INTERVAL);
      sampleCount++;
      const elapsed = Date.now() - startTime;

      const snap = path.join(SNAPDIR, `snap-custom-${sampleCount}.png`);
      await page.screenshot({ path: snap });

      report.snapshots.push({
        tick: sampleCount,
        elapsedMs: elapsed,
        screenshotPath: snap,
      });

      console.log(`[t=${elapsed}ms] Custom track snapshot ${sampleCount}`);
    }

    report.phase = 'complete';
  } catch (error) {
    report.phase = 'error';
    report.errors = report.errors || [];
    report.errors.push({
      message: error.message,
      stack: error.stack,
    });
    console.error('[fatal]', error.message);
  }

  await context.close();
  await browser.close();

  report.endTime = new Date().toISOString();
  console.log('\n=== CUSTOM TRACK REPORT ===');
  console.log(JSON.stringify(report, null, 2));
})();
