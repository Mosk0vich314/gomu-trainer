// Browser regression check for the set note sheet (tap a set number during a workout).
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
    await new Promise(resolve => server.listen(8773, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true, channel: 'msedge' });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', acceptDownloads: true });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', d => { errors.push('native dialog: ' + d.message()); d.dismiss(); });
        await page.goto('http://127.0.0.1:8773');
        await page.evaluate(async () => {
            window.db = { NoteDemo: { name: 'Note demo', weeks: { 1: { 1: [
                { name: 'Squat', type: 'main', blocks: [{ type: 'top', sets: 3, reps: 3, pct: 0.8 }] }
            ] } } } };
            localStorage.setItem('onboardingSkipped', '1');
            localStorage.setItem('seededTemplates_v2', '1');
            localStorage.setItem('global1RMs', JSON.stringify({ Squat: 150 }));
            document.getElementById('login-screen').style.display = 'none';
            currentProgram = 'NoteDemo'; selectedWeek = '1'; selectedDay = '1';
            switchTab('workout-screen'); renderWorkout();
        });
        const sheet = page.locator('#set-note-sheet');
        const setNumber = n => page.locator('#ex-0 .set-row:has(input)').nth(n - 1).locator('> span').first();
        const stored = () => page.evaluate(() => safeParse(getWorkoutKey(), {})['ex-0_b0_s2_note']);

        // Tapping the set number opens the app's own sheet, not a browser prompt.
        await setNumber(2).click();
        await sheet.waitFor({ state: 'visible' });
        assert.equal(await sheet.locator('.sn-title').innerText(), 'Squat, set 2');
        assert.match(await sheet.locator('.sn-context').innerText(), /120 kg × 3/);
        const box = sheet.locator('textarea');
        assert.equal(await box.evaluate(el => el === document.activeElement), true, 'the field is ready to type');
        assert.equal(await sheet.getByRole('button', { name: 'Remove note' }).count(), 0, 'nothing to remove yet');

        // Chips add a common note; Variant A and B exclude each other.
        await sheet.getByRole('button', { name: 'Variant A' }).click();
        await sheet.getByRole('button', { name: 'Belt' }).click();
        assert.equal(await box.inputValue(), 'Variant A, Belt');
        await sheet.getByRole('button', { name: 'Variant B' }).click();
        assert.equal(await box.inputValue(), 'Variant B, Belt');
        assert.equal(await sheet.getByRole('button', { name: 'Variant A' }).getAttribute('aria-pressed'), 'false');
        assert.equal(await sheet.getByRole('button', { name: 'Variant B' }).getAttribute('aria-pressed'), 'true');
        await sheet.getByRole('button', { name: 'Belt' }).click();
        assert.equal(await box.inputValue(), 'Variant B');
        await box.fill('Variant B, <b>grip</b> one finger out');
        await sheet.getByRole('button', { name: 'Save note' }).click();
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(await stored(), 'Variant B, <b>grip</b> one finger out');
        assert.equal(await page.locator('#ex-0 .set-note-line').innerText(), 'Variant B, <b>grip</b> one finger out');
        assert.equal(await page.locator('#ex-0 .set-note-line b').count(), 0, 'the note is text, not markup');
        assert.equal(await setNumber(2).locator('.set-note-dot').count(), 1);

        // Escape and the backdrop leave the note as it was.
        await setNumber(2).click();
        await sheet.waitFor({ state: 'visible' });
        assert.equal(await box.inputValue(), 'Variant B, <b>grip</b> one finger out');
        await box.fill('thrown away');
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(await stored(), 'Variant B, <b>grip</b> one finger out');

        // Enter saves; Remove note deletes it.
        await setNumber(2).click();
        await sheet.waitFor({ state: 'visible' });
        await box.fill('Paused');
        await box.press('Enter');
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(await stored(), 'Paused');
        await setNumber(2).click();
        await sheet.waitFor({ state: 'visible' });
        await sheet.getByRole('button', { name: 'Remove note' }).click();
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(await stored(), undefined);
        assert.equal(await page.locator('#ex-0 .set-note-line').count(), 0);

        // Phone widths: the sheet fits.
        for (const width of [320, 390]) {
            await page.setViewportSize({ width, height: 700 });
            await setNumber(1).click();
            await sheet.waitFor({ state: 'visible' });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `overflow at ${width}px`);
            await page.keyboard.press('Escape');
            await sheet.waitFor({ state: 'hidden' });
        }

        assert.deepEqual(errors, []);
        console.log('PASS: set note sheet opens from the set number, context line, chips (A/B exclusive), save, escape cancels, Enter saves, remove, escaped text, no native dialog, no overflow.');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exit(1); });
