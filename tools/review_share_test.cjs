// Browser regression check for sharing single workouts (export to a file or text, import back).
// Run with Playwright on NODE_PATH. Uses synthetic data in an isolated browser and a local static server.
const assert = require('node:assert/strict');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) {
    // Not a pass: the browser checks did not run. Put Playwright on NODE_PATH to run them.
    console.log('SKIPPED ' + require('node:path').basename(__filename) + ': Playwright is not on NODE_PATH');
    process.exit(0);
}
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

(async () => {
    const server = http.createServer((req, res) => {
        const pathname = new URL(req.url, 'http://localhost').pathname.replace(/^\/$/, '/index.html');
        if (!/^\/(?:index\.html|sw\.js|scripts\/(?:(?:app|technique-guide|program-editor|video-analysis|video-analysis-core)\.js|database\.enc)|styles\/[\w.-]+\.css|assets\/[\w/.-]+)$/.test(pathname) || pathname.includes('..')) { res.writeHead(404).end(); return; }
        const file = path.join(__dirname, '..', pathname);
        if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
        const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
        res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve => server.listen(8771, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true, channel: 'msedge' });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', acceptDownloads: true });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
        await page.goto('http://127.0.0.1:8771');
        await page.evaluate(async () => {
            window.db = {};
            localStorage.setItem('onboardingSkipped', '1');
            localStorage.setItem('seededTemplates_v2', '1');
            localStorage.setItem('customPrograms', JSON.stringify({ Custom_evil: { name: 'Leg day <img src=x onerror=alert(1)>', weeks: { 1: { 1: [
                { name: 'Squat', type: 'main', notes: 'Brace', blocks: [{ type: 'top', sets: 1, reps: 3, pct: 0.8 }, { type: 'backoff', sets: 3, reps: 5, targetRpe: 7 }] },
                { name: 'Leg Curl', type: 'accessory', blocks: [{ type: 'acc', sets: 3, reps: 12, targetRpe: 8 }] }
            ] } } } }));
            document.getElementById('login-screen').style.display = 'none';
            navigator.share = undefined; // desktop: the file is downloaded instead of shared
            await initApp();
            switchTab('library-screen');
            document.getElementById('custom-folder').open = true;
        });
        const card = id => page.locator(`#custom-folder-content .program-card[data-program-id="${id}"]`);
        const sheet = page.locator('#workout-share');

        // The old prompt()-driven Export/Import row is gone; one Import button replaces it.
        assert.equal(await page.locator('#custom-folder-content [onclick="exportCustomWorkout()"]').count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Import a workout' }).count(), 1);

        // Share: every single workout has its own button, opening a preview of what is shared.
        await card('Custom_evil').getByRole('button', { name: 'Share workout' }).click();
        await sheet.waitFor({ state: 'visible' });
        assert.equal(await sheet.locator('.ws-title').innerText(), 'Leg day <img src=x onerror=alert(1)>');
        assert.equal(await sheet.locator('img').count(), 0, 'names are text, not markup');
        assert.deepEqual(await sheet.locator('.ws-ex-name').allInnerTexts(), ['Squat', 'Leg Curl']);
        assert.deepEqual(await sheet.locator('.ws-ex-sets').allInnerTexts(), ['1 × 3, 3 × 5', '3 × 12']);
        assert.equal(await sheet.locator('.ws-sum').innerText(), '2 exercises, 7 sets');

        // Copy as text: one string a chat can carry.
        await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async t => { window.__copied = t; }; });
        await sheet.getByRole('button', { name: 'Copy as text' }).click();
        await page.waitForFunction(() => window.__copied);
        assert.equal(await sheet.getByRole('button', { name: 'Copied' }).count(), 1);
        const copied = await page.evaluate(() => window.__copied);
        assert.match(copied, /^[A-Za-z0-9+/=]+$/);

        // Share as file: without a share sheet it downloads a .json named after the workout.
        const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Share as file' }).click()]);
        assert.equal(download.suggestedFilename(), 'gomu-leg-day-img-src-x-onerror-alert-1.json');
        const filePath = await download.path();
        const fileJson = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        assert.equal(fileJson.app, 'gomu-trainer');
        assert.equal(fileJson.kind, 'workout');
        assert.equal(fileJson.workout.name, 'Leg day <img src=x onerror=alert(1)>');
        assert.match(await sheet.locator('.ws-status').innerText(), /Downloads/);
        await sheet.getByRole('button', { name: 'Close' }).click();
        await sheet.waitFor({ state: 'hidden' });

        // Import a file: lands on a new id with a distinct name, opens nothing, shows the card.
        await page.getByRole('button', { name: 'Import a workout' }).click();
        await sheet.waitFor({ state: 'visible' });
        await sheet.locator('input[type="file"]').setInputFiles(filePath);
        await sheet.waitFor({ state: 'hidden' });
        const afterFile = await page.evaluate(() => { const p = safeParse('customPrograms', {}); return Object.keys(p).map(k => [k, p[k].name]); });
        assert.equal(afterFile.length, 2);
        const imported = afterFile.find(([k]) => k !== 'Custom_evil');
        assert.match(imported[0], /^Custom_\d+$/);
        assert.equal(imported[1], 'Leg day <img src=x onerror=alert(1)> (2)');
        assert.equal(await card(imported[0]).count(), 1);
        assert.equal(await page.evaluate(id => !!db[id] && db[id].weeks[1][1].length === 2, imported[0]), true);

        // Import pasted text, including the old Base64 format ({ pid, data }).
        const legacy = await page.evaluate(() => btoa(unescape(encodeURIComponent(JSON.stringify({ pid: 'Custom_evil', data: { name: 'Old share', weeks: { 1: { 1: [{ name: 'Bench Press', type: 'main', blocks: [{ sets: 3, reps: 5 }] }] } } } })))));
        for (const [text, name] of [[copied, 'Leg day <img src=x onerror=alert(1)> (3)'], [legacy, 'Old share']]) {
            await page.getByRole('button', { name: 'Import a workout' }).click();
            await sheet.locator('textarea').fill('  ' + text + '\n');
            await sheet.getByRole('button', { name: 'Import', exact: true }).click();
            await sheet.waitFor({ state: 'hidden' });
            assert.equal(await page.evaluate(n => Object.values(safeParse('customPrograms', {})).some(p => p.name === n), name), true, name);
        }
        assert.equal(await page.evaluate(() => !!safeParse('customPrograms', {}).Custom_evil && safeParse('customPrograms', {}).Custom_evil.name.startsWith('Leg day')), true, 'an import never replaces an existing workout');

        // Rubbish is refused inside the sheet, and nothing is added.
        const before = await page.evaluate(() => Object.keys(safeParse('customPrograms', {})).length);
        await page.getByRole('button', { name: 'Import a workout' }).click();
        await sheet.locator('textarea').fill('hello coach');
        await sheet.getByRole('button', { name: 'Import', exact: true }).click();
        assert.match(await sheet.locator('.ws-error').innerText(), /not a Gomu workout/i);
        assert.equal(await page.evaluate(() => Object.keys(safeParse('customPrograms', {})).length), before);
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });

        // Phone width: nothing in the sheet or the folder spills sideways.
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 800 });
            await card('Custom_evil').getByRole('button', { name: 'Share workout' }).click();
            await sheet.waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `overflow at ${width}px`);
            await page.keyboard.press('Escape');
            await sheet.waitFor({ state: 'hidden' });
        }

        assert.deepEqual(errors, []);
        console.log('PASS: share button per workout, preview, copy as text, file download, import from file and text (old format too), name clash, rubbish refused in place, escaped names, no overflow.');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exit(1); });
