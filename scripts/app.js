        let refreshing = false;

        // Monitor the Service Worker for updates
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (refreshing) return;
                refreshing = true;
                // This line actually reloads the page for you!
                window.location.reload();
            });
        }

        // --- APP VERSION ---
        const APP_VERSION = "v2026.12.08.0002";

        // --- CANONICAL RTS TABLE ---
        // Single source of truth (see CLAUDE.md "RTS table"). Every e1RM / load
        // calculation references this constant — never inline a copy.
        const RTS_TABLE = {
            10:   [1.000, 0.960, 0.920, 0.890, 0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.690],
            9.5:  [0.980, 0.940, 0.910, 0.880, 0.850, 0.820, 0.800, 0.770, 0.750, 0.720, 0.690, 0.670],
            9:    [0.960, 0.920, 0.890, 0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.680, 0.650],
            8.5:  [0.940, 0.910, 0.880, 0.850, 0.820, 0.800, 0.770, 0.750, 0.720, 0.690, 0.670, 0.640],
            8:    [0.920, 0.890, 0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.680, 0.650, 0.630],
            7.5:  [0.910, 0.880, 0.850, 0.820, 0.800, 0.770, 0.750, 0.720, 0.690, 0.670, 0.640, 0.610],
            7:    [0.890, 0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.680, 0.650, 0.630, 0.600],
            6.5:  [0.880, 0.850, 0.820, 0.800, 0.770, 0.750, 0.720, 0.690, 0.670, 0.640, 0.610, 0.580],
            6:    [0.860, 0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.680, 0.650, 0.630, 0.600, 0.570],
            5.5:  [0.850, 0.820, 0.800, 0.770, 0.750, 0.720, 0.690, 0.670, 0.640, 0.610, 0.580, 0.550],
            5:    [0.840, 0.810, 0.790, 0.760, 0.740, 0.710, 0.680, 0.650, 0.630, 0.600, 0.570, 0.540]
        };

        // --- CANONICAL RTS LOOKUP ---
        // The ONE place the table is indexed. Every e1RM / load calculation goes
        // through rtsPct() or rtsE1RM() — never index RTS_TABLE directly.
        //
        // The table covers 1-12 reps. Past that it used to clamp to the 12-rep
        // column, which UNDER-states e1RM on high-rep sets (the real % of 1RM is
        // lower than the 12-rep value, and e1RM = weight / pct). Worse, the
        // render-time preload used the clamped % against block.reps, so a
        // programmed 15-rep block was prescribed a 12-rep load — too heavy.
        // We now continue the row's own trailing slope, floored so it can never
        // invert or run away.
        const RTS_MAX_REPS = 12;
        // High-rep e1RM is not comparable to a low-rep max, so sets above this
        // rep count still display an e1RM but never set an all-time PR.
        const PR_MAX_REPS = 12;
        // "No lift" needs a real shortfall. The prescribed load is rounded to a plate, so
        // an on-plan top set can land a kilo under the reference; that is not a miss.
        const NO_LIFT_MARGIN = 0.975;
        const RTS_PCT_FLOOR = 0.40;

        function rtsPct(rpe, reps) {
            const r = Math.round(Number(reps));
            if (!isFinite(r) || r < 1) return null;

            let p = rpe == null || String(rpe).trim() === '' ? 10 : Number(rpe);
            if (!isFinite(p) || p < 0 || p > 10) p = 10;
            p = Math.round(p * 2) / 2;

            // RPE below the table's floor of 5: subtract 2.5% per RPE point dropped.
            const row = RTS_TABLE[p >= 5 ? p : 5];
            const belowFloor = p < 5 ? (5 - p) * 0.025 : 0;

            if (r <= RTS_MAX_REPS) {
                return Math.max(RTS_PCT_FLOOR, row[r - 1] - belowFloor);
            }
            // Mean of the row's last three intervals, continued per extra rep.
            const tailStep = (row[RTS_MAX_REPS - 4] - row[RTS_MAX_REPS - 1]) / 3;
            const extrapolated = row[RTS_MAX_REPS - 1] - tailStep * (r - RTS_MAX_REPS);
            return Math.max(RTS_PCT_FLOOR, extrapolated - belowFloor);
        }

        function rtsE1RM(weight, reps, rpe) {
            const w = Number(weight);
            if (!isFinite(w) || w <= 0) return 0;
            const pct = rtsPct(rpe, reps);
            if (!pct || pct <= 0) return 0;
            return w / pct;
        }

        // --- UNIT BOUNDARY ---
        // Everything stored or calculated is kg. In lbs mode the load, bodyweight and
        // 1RM FIELDS show and accept pounds, and these four helpers are the only place
        // the two meet. Never parseFloat() a load field directly: use loadFieldKg().
        const LB_PER_KG = 2.2046;
        function isLbs() { return localStorage.getItem('preferredUnit') === 'lbs'; }
        // What the lifter typed -> kg (NaN when the field is empty or not a number).
        function kgFromEntry(v) {
            const n = parseFloat(v);
            if (!isFinite(n)) return NaN;
            return isLbs() ? Math.round(n / LB_PER_KG * 1000) / 1000 : n;
        }
        // A stored kg value -> the text a field shows ('' stays '').
        function entryFromKg(kg) {
            if (kg === '' || kg === null || kg === undefined) return '';
            const n = parseFloat(kg);
            if (!isFinite(n)) return '';
            return String(parseFloat((isLbs() ? n * LB_PER_KG : n).toFixed(isLbs() ? 1 : 2)));
        }
        function loadFieldKg(input) { return input ? kgFromEntry(input.value) : NaN; }
        function setLoadField(input, kg) { if (input) input.value = entryFromKg(kg); }
        // A load as it is kept in the session blob and in lastUsedWeights: a kg string.
        function loadFieldKgString(input) {
            const kg = loadFieldKg(input);
            return isFinite(kg) ? String(kg) : '';
        }

        // --- TRAINING WEEK ---
        // One definition of where the week starts, shared by the Home week row and
        // "This week" (they used to disagree: Saturday against Monday). Saturday is the
        // default because that is the schedule the week row was built around.
        const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        function weekStartDay() {
            const d = parseInt(localStorage.getItem('weekStart'), 10);
            return d >= 0 && d <= 6 ? d : 6;
        }
        // Midnight on the first day of the training week containing `from` (default: now).
        function weekStartDate(from) {
            const d = from ? new Date(from) : new Date();
            d.setHours(0, 0, 0, 0);
            d.setDate(d.getDate() - ((d.getDay() - weekStartDay() + 7) % 7));
            return d;
        }
        function cycleWeekStart() {
            const order = [6, 0, 1]; // Saturday, Sunday, Monday
            localStorage.setItem('weekStart', String(order[(order.indexOf(weekStartDay()) + 1) % order.length]));
            renderAppearance();
            updateDashboard();
        }

        // --- HTML ESCAPE ---
        // Every user-controlled string that reaches innerHTML goes through one of
        // these two. Exercise names, coach notes and warm-up items are all
        // user-editable and all end up in template literals, so "it's only my own
        // data" is not a defence: importData() applies a backup file wholesale.
        //
        // escapeHtml  -> HTML text content AND quoted attribute values (single or double).
        // escapeJsAttr -> a JS single-quoted string inside an HTML attribute,
        //                 e.g. onclick="doThing('<value>')".
        function escapeHtml(str) {
            if (str === null || str === undefined) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function escapeJsAttr(str) {
            if (str === null || str === undefined) return '';
            // Backslash-escape for the JS string literal first, then HTML-escape:
            // the attribute parser decodes entities before the JS parser runs.
            return escapeHtml(String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n'));
        }

        function videoAnalysisCaption(data) {
            if (!data || data.version !== 1 || data.reviewed !== true || !Number.isInteger(data.reps) || data.reps < 1 || data.reps > 20
                || !Number.isFinite(data.lastVelocity) || data.lastVelocity <= 0 || !Number.isFinite(data.velocityLoss)) return '';
            return `Video: ${data.reps} reps · last press ≈ ${data.lastVelocity.toFixed(2)} m/s vertically · ${Math.round(data.velocityLoss)}% slower than fastest`;
        }

        // --- GLOBAL ERROR SURFACE ---
        // A single uncaught exception used to leave a silently broken screen.
        // Show a small toast so failures are visible on the gym floor.
        let _errToastLast = 0;
        function showErrorToast(msg) {
            const now = Date.now();
            if (now - _errToastLast < 5000) return; // throttle spam
            _errToastLast = now;
            const existing = document.getElementById('app-error-toast');
            if (existing) existing.remove();
            const t = document.createElement('div');
            t.id = 'app-error-toast';
            t.style.cssText = 'position:fixed;bottom:90px;left:50%;transform:translateX(-50%);background:#7f1d1d;color:#fff;padding:10px 16px;border-radius:10px;font-size:12px;font-weight:700;z-index:9999;max-width:calc(100vw - 40px);box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.5);';
            t.textContent = '⚠️ ' + msg;
            document.body.appendChild(t);
            setTimeout(() => { if (t.parentNode) t.remove(); }, 6000);
        }
        window.addEventListener('error', (e) => showErrorToast(e.message || 'Unexpected error'));
        window.addEventListener('unhandledrejection', (e) => showErrorToast((e.reason && e.reason.message) || 'Unexpected async error'));

        // --- THEMES ---
        // Four palettes, each in a dark and a light cut. `accent` and `teal` must stay
        // readable as TEXT on the theme's card, so the light cuts use the palette's deep
        // colours (or a darkened orange) rather than its pastel fills.
        const THEMES = [
            // bg is a deepened (dark) or shaded (light) step below the palette surface so cards lift off it.
            // Burning Flame / Truffle Trouble on Abyssal Anchorfish Blue + Blue Fantastic
            { name: 'Flame Dark',       palette: 'Flame',      mode: 'dark',  accent: '#FFB162', teal: '#DE8566', bg: '#0D141B', card: '#1F2B39', inputBg: '#314256', border: '#44576F', textMain: '#EEE9DF', textMuted: '#C9C1B1' },
            { name: 'Flame Light',      palette: 'Flame',      mode: 'light', accent: '#A35139', accentFill: '#FFB162', teal: '#2C3B4D', bg: '#DDD5C5', card: '#F8F5EE', inputBg: '#EAE4D8', border: '#BDB4A2', textMain: '#1B2632', textMuted: '#55606E' },
            // Melonade / Royal Seal on Rhapsody in Blue, Ice Shard / Polar Fog text
            { name: 'Seal Dark',        palette: 'Seal',       mode: 'dark',  accent: '#FFAB6E', teal: '#E86A92', bg: '#000A16', card: '#002244', inputBg: '#0E3563', border: '#2A4F7C', textMain: '#F9FAFA', textMuted: '#B9C6D2' },
            { name: 'Seal Light',       palette: 'Seal',       mode: 'light', accent: '#69092D', accentFill: '#FFAB6E', teal: '#B85A1E', bg: '#D8E2E9', card: '#F9FAFA', inputBg: '#E8EEF2', border: '#B1C2CF', textMain: '#002244', textMuted: '#4A5F7A' },
            // #F06543 / #F09D51 on #313638
            { name: 'Coral Dark',       palette: 'Coral',      mode: 'dark',  accent: '#F06543', teal: '#F09D51', bg: '#17191B', card: '#2D3234', inputBg: '#3F4649', border: '#565E61', textMain: '#E8E9EB', textMuted: '#B5B5AD' },
            { name: 'Coral Light',      palette: 'Coral',      mode: 'light', accent: '#C73D1B', accentFill: '#F06543', teal: '#A85D12', tealFill: '#F09D51', bg: '#D9D9D2', card: '#F7F7F8', inputBg: '#E8E9EB', border: '#BCBBB0', textMain: '#313638', textMuted: '#5C6265' },
            // Forsythia / Deep Saffron on Oceanic Noir + Nocturnal Expedition
            { name: 'Expedition Dark',  palette: 'Expedition', mode: 'dark',  accent: '#FFC801', teal: '#FF9932', bg: '#09141A', card: '#172B36', inputBg: '#114C5A', border: '#2D6470', textMain: '#F1F6F4', textMuted: '#B8CEC8' },
            { name: 'Expedition Light', palette: 'Expedition', mode: 'light', accent: '#B85C00', accentFill: '#FFC801', teal: '#114C5A', bg: '#D3E3DC', card: '#F9FBFA', inputBg: '#E6F0EC', border: '#A6C2B7', textMain: '#172B36', textMuted: '#4D666F' },
            // Tobiko Orange / Sneezeweeds on Blind Forest + Kyuri Green, White Chalk / Radiant Dawn
            { name: 'Kyuri Dark',       palette: 'Kyuri',      mode: 'dark',  accent: '#F26B20', accentFill: '#E45C10', teal: '#F2B635', bg: '#111A00', card: '#223300', inputBg: '#34470E', border: '#4B5D16', textMain: '#F6F4F1', textMuted: '#D3CCB6' },
            { name: 'Kyuri Light',      palette: 'Kyuri',      mode: 'light', accent: '#B4470A', accentFill: '#E45C10', teal: '#4B5D16', bg: '#DDCFB0', card: '#F6F4F1', inputBg: '#ECE2CE', border: '#C9BC9C', textMain: '#223300', textMuted: '#5A6440' },
            // Toxic Orange / Aqua Mist on Black Kite + Garnet, Morning Snow / Amazon Mist
            { name: 'Kite Dark',        palette: 'Kite',       mode: 'dark',  accent: '#FF6037', teal: '#A0C9CB', bg: '#120808', card: '#351E1C', inputBg: '#4A2C2A', border: '#733635', textMain: '#F5F4ED', textMuted: '#CFC4BC' },
            { name: 'Kite Light',       palette: 'Kite',       mode: 'light', accent: '#C33F1A', accentFill: '#FF6037', teal: '#2E6A6E', tealFill: '#A0C9CB', bg: '#D8D8C3', card: '#F5F4ED', inputBg: '#ECECDC', border: '#C2C0AA', textMain: '#351E1C', textMuted: '#6B5452' },
            // First Colors of Spring / Mantis on Midnight Mirage + Nuit Blanche, Praxeti White; Picture Book Green
            { name: 'Mirage Dark',      palette: 'Mirage',     mode: 'dark',  accent: '#DBE64C', teal: '#74C365', bg: '#000610', card: '#001F3F', inputBg: '#0E3463', border: '#1E488F', textMain: '#F6F7ED', textMuted: '#B5C2CF' },
            { name: 'Mirage Light',     palette: 'Mirage',     mode: 'light', accent: '#00804C', accentFill: '#DBE64C', teal: '#1E488F', bg: '#D9DFC6', card: '#F6F7ED', inputBg: '#EAEEDB', border: '#BAC3A8', textMain: '#001F3F', textMuted: '#4A5C6E' },
        ];
        // A stored name from the old theme list (Ember, Inferno...) falls back to the default.
        const currentTheme = () => THEMES.find(t => t.name === localStorage.getItem('appTheme')) || THEMES[0];

        window.themePickerExpanded = false;
        window.toggleThemePicker = function() {
            window.themePickerExpanded = !window.themePickerExpanded;
            renderAppearance();
        };

        // Appearance controls, shown in the settings sheet (History > gear).
        window.renderAppearance = function() {
            const slot = document.getElementById('appearance-settings');
            if (!slot) return;
            const active = currentTheme();
            const isLight = active.mode === 'light';
            const oled = (localStorage.getItem('bgMode') || 'Matte') === 'OLED';
            // One swatch per palette, drawn in the active mode's colours.
            const swatches = THEMES.filter(t => t.mode === active.mode);
            slot.innerHTML = `
                <div class="settings-row">
                    <div><div class="settings-row-title">Theme</div><div class="settings-row-sub">${escapeHtml(active.palette)}</div></div>
                    <button type="button" class="settings-chip" onclick="toggleThemePicker()">${window.themePickerExpanded ? 'Close' : 'Change'}</button>
                </div>
                <div class="theme-swatches" ${window.themePickerExpanded ? '' : 'hidden'}>
                    ${swatches.map(t => `<button type="button" class="theme-swatch${t.name === active.name ? ' active' : ''}" onclick="applyTheme('${t.name}');renderAppearance()" aria-label="${t.palette} theme" aria-pressed="${t.name === active.name}" style="background:${t.card};color:${t.textMain};"><i style="background:${t.accentFill || t.accent};"></i><i style="background:${t.tealFill || t.teal};"></i><span>${t.palette}</span></button>`).join('')}
                </div>
                <div class="settings-row">
                    <div><div class="settings-row-title">Light mode</div><div class="settings-row-sub">Every theme has a dark and a light version.</div></div>
                    <button type="button" class="settings-chip${isLight ? ' on' : ''}" aria-pressed="${isLight}" onclick="toggleThemeMode()">${isLight ? 'On' : 'Off'}</button>
                </div>
                <div class="settings-row">
                    <div><div class="settings-row-title">Units</div><div class="settings-row-sub">${isLbs() ? 'Loads are entered in pounds, rounded to 5 lb, with pound plates.' : 'Loads are entered in kilograms.'}</div></div>
                    <button type="button" class="settings-chip" onclick="window.toggleUnit(); renderAppearance()">${getUnit() === 'kg' ? 'kg' : 'lbs'}</button>
                </div>
                <div class="settings-row">
                    <div><div class="settings-row-title">Week starts on</div><div class="settings-row-sub">Used by the week row and "This week" on Home.</div></div>
                    <button type="button" class="settings-chip" onclick="cycleWeekStart()">${WEEKDAY_NAMES[weekStartDay()]}</button>
                </div>
                <div class="settings-row">
                    <div><div class="settings-row-title">Stay unlocked</div><div class="settings-row-sub">This phone remembers the password between launches.</div></div>
                    <button type="button" class="settings-chip${stayUnlockedOn() ? ' on' : ''}" aria-pressed="${stayUnlockedOn()}" onclick="toggleStayUnlocked()">${stayUnlockedOn() ? 'On' : 'Off'}</button>
                </div>
                <div class="settings-row">
                    <div><div class="settings-row-title">Lock app</div><div class="settings-row-sub">Forgets the password on this phone and asks for it again.</div></div>
                    <button type="button" class="settings-chip" onclick="lockApp()">Lock</button>
                </div>
                ${isLight ? '' : `<div class="settings-row">
                    <div><div class="settings-row-title">Pure black background</div><div class="settings-row-sub">Saves battery on OLED screens.</div></div>
                    <button type="button" class="settings-chip${oled ? ' on' : ''}" aria-pressed="${oled}" onclick="toggleBackgroundMode()">${oled ? 'On' : 'Off'}</button>
                </div>`}`;
        };

        // Same palette, other mode.
        window.toggleThemeMode = function() {
            const active = currentTheme();
            const other = THEMES.find(t => t.palette === active.palette && t.mode !== active.mode);
            if (other) window.applyTheme(other.name);
            renderAppearance();
        };

        window.toggleBackgroundMode = function() {
            const current = localStorage.getItem('bgMode') || 'Matte';
            const next = current === 'Matte' ? 'OLED' : 'Matte';
            localStorage.setItem('bgMode', next);
            window.applyTheme(currentTheme().name);
            renderAppearance();
        };

        const hexToRgbTriple = (hex) => {
            const h = hex.replace('#', '');
            const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
            const n = parseInt(full, 16);
            return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
        };
        // WCAG relative luminance, to pick the ink that sits on an accent fill.
        const hexLuminance = (hex) => {
            const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            const [r, g, b] = hexToRgbTriple(hex).split(',').map(Number);
            return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        };

        window.applyTheme = function(name) {
            const theme = THEMES.find(t => t.name === name) || THEMES[0];
            const isLight = theme.mode === 'light';
            // The pure-black option only makes sense under a dark theme.
            const oled = !isLight && (localStorage.getItem('bgMode') || 'Matte') === 'OLED';
            const root = document.documentElement;
            const bg = oled ? '#000000' : theme.bg;

            root.style.setProperty('--accent', theme.accent);
            root.style.setProperty('--teal', theme.teal);
            root.style.setProperty('--accent-rgb', hexToRgbTriple(theme.accent));
            root.style.setProperty('--teal-rgb', hexToRgbTriple(theme.teal));
            root.style.setProperty('--text-main', theme.textMain);
            root.style.setProperty('--text-muted', theme.textMuted);
            root.style.setProperty('--bg', bg);
            root.style.setProperty('--card', oled ? '#0a0a0a' : theme.card);
            root.style.setProperty('--input-bg', oled ? '#121212' : theme.inputBg);
            root.style.setProperty('--border', oled ? '#1a1a1a' : theme.border);

            // Ink for text on an accent/teal fill: the theme's dark or light extreme,
            // whichever contrasts. Hairlines and washes tint toward the text colour.
            const darkInk = isLight ? theme.textMain : theme.bg;
            const lightInk = isLight ? theme.card : theme.textMain;
            // Fills may be brighter than the text accent (accentFill / tealFill, light themes).
            const accentFill = theme.accentFill || theme.accent, tealFill = theme.tealFill || theme.teal;
            root.style.setProperty('--accent-fill', accentFill);
            root.style.setProperty('--teal-fill', tealFill);
            root.style.setProperty('--on-accent', hexLuminance(accentFill) > 0.3 ? darkInk : lightInk);
            root.style.setProperty('--on-teal', hexLuminance(tealFill) > 0.3 ? darkInk : lightInk);
            root.style.setProperty('--tint-rgb', isLight ? hexToRgbTriple(theme.textMain) : '255, 255, 255');
            root.style.colorScheme = theme.mode;
            root.dataset.themeMode = theme.mode;
            const meta = document.querySelector('meta[name="theme-color"]');
            if (meta) meta.setAttribute('content', bg);

            localStorage.setItem('appTheme', theme.name);
        };

        window.applyTheme(currentTheme().name);

        // Which coach notes are expanded, keyed by program/week/day/exercise so the
        // state survives renderWorkout() but doesn't leak onto another day.
        const openCoachNotes = new Set();
        const coachNoteKey = (exIndex) => `${currentProgram}|${selectedWeek}|${selectedDay}|${exIndex}`;

        // --- ENCRYPTED DATABASE LOGIC ---
        // tools/encrypt_db.py now derives at 600k (the OWASP floor for PBKDF2-SHA256);
        // 100k stays in the list so a database.enc produced before that bump still
        // opens. Drop the legacy entry once you have deployed at least once.
        const PBKDF2_ITERATION_CANDIDATES = [600000, 100000];

        async function decryptDatabase(password) {
            let b64;
            try {
                const resp = await fetch('./scripts/database.enc?v=' + APP_VERSION);
                if (!resp.ok) throw new Error('HTTP ' + resp.status);
                b64 = await resp.text();
            } catch (e) {
                throw new Error('Could not load workout programs. Reconnect and try again.');
            }
            let raw;
            try {
                raw = Uint8Array.from(atob(b64.trim()), c => c.charCodeAt(0));
                if (raw.length < 44) throw new Error('Incomplete encrypted database');
            } catch (e) {
                throw new Error('Workout programs could not be read. Reconnect and try again.');
            }

            const salt = raw.slice(0, 16);
            const iv = raw.slice(16, 28);
            const ciphertext = raw.slice(28);

            const keyMaterial = await crypto.subtle.importKey(
                'raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']
            );

            let lastErr = null;
            for (const iterations of PBKDF2_ITERATION_CANDIDATES) {
                try {
                    const key = await crypto.subtle.deriveKey(
                        { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
                        keyMaterial,
                        { name: 'AES-GCM', length: 256 },
                        false,
                        ['decrypt']
                    );
                    const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
                    new Function(new TextDecoder().decode(decrypted))();
                    return;
                } catch (e) { lastErr = e; }
            }
            throw lastErr || new Error('Decryption failed');
        }

        async function bootWithPassword(password, silent) {
            // Preserve the cached password on network failures; only an actual
            // decryption failure invalidates it.
            try {
                await decryptDatabase(password);
            } catch (e) {
                if (silent && e.name === 'OperationError') {
                    sessionStorage.removeItem('gomu_key');
                    forgetPassword(); // the vault password changed: the remembered one is dead
                }
                document.getElementById('login-screen').style.display = '';
                const errorText = document.getElementById('login-error');
                errorText.textContent = e.name === 'OperationError'
                    ? 'Unable to unlock. Check your password and try again.'
                    : (e.message || 'Unable to start the app. Please try again.');
                errorText.style.display = 'block';
                if (!silent) {
                    const card = document.getElementById('login-card');
                    card.style.transform = 'translateX(-10px)';
                    setTimeout(() => card.style.transform = 'translateX(10px)', 50);
                    setTimeout(() => card.style.transform = 'translateX(-10px)', 100);
                    setTimeout(() => card.style.transform = 'translateX(10px)', 150);
                    setTimeout(() => card.style.transform = 'translateX(0)', 200);
                }
                return;
            }
            sessionStorage.setItem('gomu_key', password);
            if (!silent) rememberPassword(password);
            if (!silent) {
                const loginScreen = document.getElementById('login-screen');
                loginScreen.style.transition = 'opacity 0.4s ease';
                loginScreen.style.opacity = '0';
                setTimeout(() => { loginScreen.style.display = 'none'; }, 400);
            } else {
                document.getElementById('login-screen').style.display = 'none';
            }
            try {
                await initApp();
            } catch (e) {
                console.error('Boot error after successful decryption:', e);
                showErrorToast('Startup error: ' + (e && e.message ? e.message : e));
            }
        }

        // --- STAY UNLOCKED ON THIS DEVICE ---
        // sessionStorage dies with the tab, so Android asked for the password on every
        // cold start. The password is now kept across launches, but not in the clear: a
        // random AES-GCM key that cannot be exported (extractable: false) lives in
        // IndexedDB and wraps it. Script on this origin can use the key, nothing can read
        // it out, and "Lock app" in Settings deletes both. Device-bound on purpose:
        // neither part is in any backup.
        const VAULT_REMEMBER_KEY = 'vaultRemember';
        function stayUnlockedOn() { return localStorage.getItem('stayUnlocked') !== 'false'; }
        async function rememberPassword(password) {
            if (!password || !stayUnlockedOn()) return;
            try {
                const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
                const iv = crypto.getRandomValues(new Uint8Array(12));
                const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(password));
                await setDB(VAULT_REMEMBER_KEY, { key, iv, ct });
            } catch (e) { console.warn('Could not remember the password on this device:', e); }
        }
        async function recallPassword() {
            try {
                const saved = await getDB(VAULT_REMEMBER_KEY, null);
                if (!saved || !saved.key) return null;
                const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.key, saved.ct);
                return new TextDecoder().decode(plain);
            } catch (e) { return null; }
        }
        async function forgetPassword() {
            try { await setDB(VAULT_REMEMBER_KEY, null); } catch (e) {}
        }
        window.toggleStayUnlocked = async function() {
            if (stayUnlockedOn()) {
                localStorage.setItem('stayUnlocked', 'false');
                await forgetPassword();
            } else {
                localStorage.removeItem('stayUnlocked');
                await rememberPassword(sessionStorage.getItem('gomu_key'));
            }
            renderAppearance();
        };
        window.lockApp = async function() {
            flushSessionState();
            await forgetPassword();
            sessionStorage.removeItem('gomu_key');
            window.location.reload();
        };

        window.checkLogin = function() {
            const input = document.getElementById('login-password').value;
            bootWithPassword(input, false);
        };

        // --- INDEXED DB ENGINE (Unlimited Storage) ---
        const DB_NAME = 'GomuTrainerDB';
        const STORE_NAME = 'appData';
        let workoutHistoryCache = []; // Lightning-fast synchronous memory cache

        function initDB() {
            return new Promise((resolve, reject) => {
                const request = indexedDB.open(DB_NAME, 1);
                request.onupgradeneeded = (e) => {
                    if (!e.target.result.objectStoreNames.contains(STORE_NAME)) {
                        e.target.result.createObjectStore(STORE_NAME);
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        }

        async function setDB(key, value) {
            const db = await initDB();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put(value, key);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                // A full disk aborts the transaction without an error event on the
                // request, which used to leave this promise pending forever.
                tx.onabort = () => reject(tx.error || new Error('Storage write was aborted'));
            });
        }

        // Workout history is the one store that must never fail quietly. If IndexedDB
        // refuses the write, the newest logs are parked in localStorage and merged back
        // in on the next launch (bootDatabase), and the lifter is told.
        const UNSAVED_HISTORY_KEY = 'unsavedHistory';
        function saveHistory() {
            return setDB('workoutHistory', workoutHistoryCache).then(() => {
                localStorage.removeItem(UNSAVED_HISTORY_KEY);
                return true;
            }).catch(err => {
                console.error('History save failed:', err);
                try { localStorage.setItem(UNSAVED_HISTORY_KEY, JSON.stringify(workoutHistoryCache.slice(0, 5))); } catch (e) {}
                showErrorToast('History was not saved. Export a backup from Settings.');
                return false;
            });
        }

        async function getDB(key, fallback = null) {
            const db = await initDB();
            return new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const request = tx.objectStore(STORE_NAME).get(key);
                request.onsuccess = () => resolve(request.result !== undefined ? request.result : fallback);
                request.onerror = () => reject(request.error);
            });
        }

        async function bootDatabase() {
            let dbHistory = await getDB('workoutHistory');
            // Migration: Move old localStorage data to IndexedDB
            if (!dbHistory) {
                const legacy = localStorage.getItem('workoutHistory');
                if (legacy) {
                    dbHistory = JSON.parse(legacy);
                    await setDB('workoutHistory', dbHistory);
                    localStorage.removeItem('workoutHistory'); 
                } else {
                    dbHistory = [];
                }
            }
            workoutHistoryCache = dbHistory;
            // Logs parked by a failed save (see saveHistory) go back in, then we retry.
            const parked = safeParse(UNSAVED_HISTORY_KEY, null);
            if (Array.isArray(parked) && parked.length) {
                workoutHistoryCache = mergeHistoryById(workoutHistoryCache, parked);
                await saveHistory();
            }
        }

        // --- BATCHED SESSION WRITES ---
        // Declared above safeParse on purpose: safeParse touches _sessionFlushTimer
        // and runs at module load (activeWorkout / completedDays), so a `let` sitting
        // further down the file would be in its temporal dead zone.
        let _sessionCacheKey = null;
        let _sessionCache = null;
        let _sessionFlushTimer = null;

        function flushSessionState() {
            if (_sessionFlushTimer) { clearTimeout(_sessionFlushTimer); _sessionFlushTimer = null; }
            if (_sessionCacheKey && _sessionCache) {
                try { localStorage.setItem(_sessionCacheKey, JSON.stringify(_sessionCache)); }
                catch (e) { console.error('Session save failed:', e); }
            }
            // Other edit paths write directly to storage after flushing. Re-read on
            // the next batch so an old cached object cannot overwrite those edits.
            _sessionCacheKey = null;
            _sessionCache = null;
        }

        // --- UPDATED SAFEPARSE (Hijacks history reads to use memory cache) ---
        function safeParse(key, fallback) {
            if (key === 'workoutHistory') return workoutHistoryCache;
            // A pending batched session write must land before anyone reads that key.
            if (_sessionFlushTimer && key === _sessionCacheKey) flushSessionState();
            
            try {
                const item = localStorage.getItem(key);
                if (!item) return fallback;
                const parsed = JSON.parse(item);
                return parsed !== null ? parsed : fallback;
            } catch (e) {
                console.error(`Memory cleared for ${key} due to corruption.`);
                return fallback;
            }
        }

        let currentProgram = null;
        let selectedWeek = null;
        let selectedDay = null;
        let activeWorkout = safeParse('activeWorkout', null);
        let completedDays = safeParse('completedDays', {});

        let timerInterval;
        let timeLeft = 0;
        let timerTargetMs = 0;

        let workoutDurationInterval;
        let insultedThisSession = {}; // tracks which exercises already got insulted this workout

        // NEW: Background Web Worker to prevent mobile browsers from pausing the timer
        const workerCode = `
            let interval;
            self.onmessage = function(e) {
                if (e.data === 'start') {
                    clearInterval(interval);
                    interval = setInterval(() => self.postMessage('tick'), 1000);
                } else if (e.data === 'stop') {
                    clearInterval(interval);
                }
            };
        `;
        const timerWorker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' })));

        // --- NEW: REGISTER THE BACKGROUND SERVICE WORKER ---
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                // Since sw.js is in the root, the path is just './sw.js'
                navigator.serviceWorker.register('./sw.js')
                    .then(reg => console.log('Service Worker registered at root!'))
                    .catch(err => console.log('SW registration failed:', err));
            });
        }

        // --- SCREEN WAKE LOCK: keep the screen on while a workout is active ---
        // The OS auto-releases the lock whenever the page is hidden; the
        // visibilitychange handler below re-acquires it on return.
        let wakeLockSentinel = null;
        let wakeLockPending = false;
        async function requestWakeLock() {
            if (!('wakeLock' in navigator) || wakeLockSentinel || wakeLockPending) return;
            if (!activeWorkout || document.visibilityState !== 'visible') return;
            wakeLockPending = true;
            try {
                const sentinel = await navigator.wakeLock.request('screen');
                // A workout can finish while the OS is granting the request.
                if (!activeWorkout || document.visibilityState !== 'visible') {
                    await sentinel.release();
                    return;
                }
                wakeLockSentinel = sentinel;
                sentinel.addEventListener('release', () => {
                    if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
                });
            } catch (e) {
                wakeLockSentinel = null; // e.g. battery saver mode denies it — not fatal
            } finally {
                wakeLockPending = false;
            }
        }
        function releaseWakeLock() {
            if (wakeLockSentinel) {
                wakeLockSentinel.release().catch(() => {});
                wakeLockSentinel = null;
            }
        }
        // Acquire/release based on whether a workout is in progress.
        // Called from updateBanners/updateDashboard so every start/finish/cancel path is covered.
        function syncWakeLock() {
            if (activeWorkout) requestWakeLock(); else releaseWakeLock();
        }

        // Handle when the user swipes to the home screen and comes back
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                // 1. Re-acquire the screen wake lock
                if (typeof activeWorkout !== 'undefined' && activeWorkout) requestWakeLock();
                
                // 2. Clear any stuck OS notifications instantly
                if ('serviceWorker' in navigator) {
                    navigator.serviceWorker.ready.then(function(reg) {
                        reg.getNotifications({tag: 'gomu-timer'}).then(function(notifications) {
                            notifications.forEach(n => n.close());
                        });
                    });
                }

                // 3. Catch up the timer!
                const banner = document.getElementById('rest-timer-banner');
                if (banner && banner.classList.contains('active')) {
                    timeLeft = Math.round((timerTargetMs - Date.now()) / 1000);
                    updateTimerDisplay();
                    
                    if (timeLeft <= 0 && !banner.classList.contains('finished')) {
                        playBeep(); // Play the sound the exact second they open the app
                        completeTimer(); 
                    }
                }
            }
        });

        // MODAL FUNCTIONS
        window.openCustomTimerModal = function() {
            const modal = document.getElementById('custom-timer-modal');
            const card = modal.querySelector('.modal-card');
            const fab = document.querySelector('.global-timer-fab');
            
            document.getElementById('custom-timer-input').value = '';
            modal.style.display = 'flex';
            
            // Safety Check: Only animate from the FAB if it actually exists on screen!
            if (fab && fab.offsetWidth > 0) {
                const fabRect = fab.getBoundingClientRect();
                const cardRect = card.getBoundingClientRect();
                const deltaX = (fabRect.left + fabRect.width/2) - (cardRect.left + cardRect.width/2);
                const deltaY = (fabRect.top + fabRect.height/2) - (cardRect.top + cardRect.height/2);
                
                card.animate([
                    { transform: `translate(${deltaX}px, ${deltaY}px) scale(0.1)`, opacity: 0, borderRadius: '50px' },
                    { transform: 'translate(0, 0) scale(1)', opacity: 1, borderRadius: '20px' }
                ], { duration: 250, easing: 'ease-out' });
            } else {
                // Standard Pop-in Fallback
                card.animate([
                    { transform: 'scale(0.8)', opacity: 0 },
                    { transform: 'scale(1)', opacity: 1 }
                ], { duration: 200, easing: 'ease-out' });
            }
        };

        window.closeCustomTimerModal = function() {
            const modal = document.getElementById('custom-timer-modal');
            const card = modal.querySelector('.modal-card');
            const fab = document.querySelector('.global-timer-fab');
            
            if (fab && fab.offsetWidth > 0) {
                const fabRect = fab.getBoundingClientRect();
                const cardRect = card.getBoundingClientRect();
                const deltaX = (fabRect.left + fabRect.width/2) - (cardRect.left + cardRect.width/2);
                const deltaY = (fabRect.top + fabRect.height/2) - (cardRect.top + cardRect.height/2);
                
                card.animate([
                    { transform: 'translate(0, 0) scale(1)', opacity: 1, borderRadius: '20px' },
                    { transform: `translate(${deltaX}px, ${deltaY}px) scale(0.1)`, opacity: 0, borderRadius: '50px' }
                ], { duration: 200, easing: 'ease-in' });
            } else {
                card.animate([
                    { transform: 'scale(1)', opacity: 1 },
                    { transform: 'scale(0.8)', opacity: 0 }
                ], { duration: 150, easing: 'ease-in' });
            }
            
            // Absolute failsafe to ensure the black screen ALWAYS disappears
            setTimeout(() => {
                modal.style.display = 'none';
            }, 190);
        };

        window.submitCustomTimer = function() {
            const val = parseFloat(document.getElementById('custom-timer-input').value);
            if (!isNaN(val) && val > 0) {
                startTimer(Math.round(val * 60));
                closeCustomTimerModal();
            }
        };

        function startWorkoutTimer() {
            clearInterval(workoutDurationInterval);
            const timerEl = document.getElementById('workout-duration');
            if (!timerEl) return;

            if (activeWorkout) {
                // Retroactive fix: if you had a workout active before the update, give it a start time NOW
                if (!activeWorkout.startTime) {
                    activeWorkout.startTime = Date.now();
                    localStorage.setItem('activeWorkout', JSON.stringify(activeWorkout));
                }
                
                timerEl.style.display = 'block';

                const updateTimer = () => {
                    const diffMs = Date.now() - activeWorkout.startTime;
                    const totalSecs = Math.floor(diffMs / 1000);
                    const h = Math.floor(totalSecs / 3600);
                    const m = Math.floor((totalSecs % 3600) / 60).toString().padStart(2, '0');
                    const s = (totalSecs % 60).toString().padStart(2, '0');
                    timerEl.innerText = h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
                };

                updateTimer(); 
                workoutDurationInterval = setInterval(updateTimer, 1000);
            } else {
                timerEl.style.display = 'none';
            }
        }

        function showConfirm(title, message, confirmText = 'Confirm', cancelText = 'Cancel', isDangerous = false) {
            return new Promise((resolve) => {
                const modal = document.getElementById('confirm-modal');
                const titleEl = document.getElementById('confirm-title');
                const msgEl = document.getElementById('confirm-message');
                const confirmBtn = document.getElementById('confirm-ok');
                const cancelBtn = document.getElementById('confirm-cancel');

                titleEl.innerText = title;
                msgEl.innerText = message;
                confirmBtn.innerText = confirmText;
                cancelBtn.innerText = cancelText;

                confirmBtn.className = 'modal-btn confirm';
                if (isDangerous) confirmBtn.classList.add('danger');

                modal.style.display = 'flex';

                const onConfirm = () => { cleanup(); resolve(true); };
                const onCancel = () => { cleanup(); resolve(false); };

                const cleanup = () => {
                    modal.style.display = 'none';
                    confirmBtn.removeEventListener('click', onConfirm);
                    cancelBtn.removeEventListener('click', onCancel);
                };

                confirmBtn.addEventListener('click', onConfirm);
                cancelBtn.addEventListener('click', onCancel);
            });
        }

        // The confirm modal with one button: the app's own alert(). Never use the browser's.
        function showNotice(title, message, okText = 'OK') {
            const cancelBtn = document.getElementById('confirm-cancel');
            cancelBtn.style.display = 'none';
            return showConfirm(title, message, okText).finally(() => { cancelBtn.style.display = ''; });
        }

        async function initApp() {
            await bootDatabase(); // CRITICAL: Wait for history to load into memory

            // Update version display
            const versionEl = document.getElementById('app-version-text');
            if (versionEl) versionEl.innerText = APP_VERSION;

            const savedProgram = localStorage.getItem('activeProgram');
            if (savedProgram && db[savedProgram]) {
                currentProgram = savedProgram;
                if(activeWorkout && activeWorkout.program === savedProgram) {
                    selectedWeek = activeWorkout.week;
                    selectedDay = activeWorkout.day;
                } else {
                    const wks = Object.keys(db[currentProgram].weeks).sort((a,b) => a - b);
                    if(wks.length > 0) {
                        selectedWeek = wks[0];
                        const dys = Object.keys(db[currentProgram].weeks[selectedWeek]).sort((a,b) => a - b);
                        selectedDay = dys[0];
                    }
                }
            }
            updateDashboard();
            updateLibraryUI();
            checkOnboarding();
            updateGDriveUI(); // Feature 1: refresh Drive connection status
            populateExerciseDatalist(); // autocomplete source for Swap / Add modals
        }

        // AMRAP is a per-SET property, not per-block. A block flagged with `amrap: true`
        // makes only its LAST set an AMRAP; `amrap: <n>` targets a specific 1-based set
        // within the block. Returns the 1-based AMRAP set index for the block, or null.
        function amrapSetIndex(block) {
            if (!block) return null;
            if (block.amrap === true) return block.sets;          // last set of the block
            if (typeof block.amrap === 'number') return block.amrap; // explicit set index
            return null;
        }
        // EVERY set of the block is AMRAP: `amrap: "all"`, a single-set AMRAP block, or a
        // rep-counted block with no rep count (OCR'd "AMRAP" programs store reps: 0).
        function blockIsAllAmrap(block) {
            if (!block || block.durationMin) return false;
            if (block.amrap === 'all') return true;
            if (amrapSetIndex(block) !== null && block.sets === 1) return true;
            return !(parseFloat(block.reps) > 0);
        }
        function isAmrapSet(block, s) {
            return blockIsAllAmrap(block) || amrapSetIndex(block) === s;
        }

        const TAB_ORDER = ['library-screen', 'home-screen', 'history-screen'];
        function switchTab(tabId) {
            const currentScreen = document.querySelector('.app-screen.active');
            const next = document.getElementById(tabId);
            if (!next) { console.error('switchTab: no screen with id', tabId); return; }

            document.querySelectorAll('.app-screen').forEach(screen => screen.classList.remove('active'));
            document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
            next.classList.add('active');
            // A new screen opens at its top, not at the previous screen's scroll offset.
            if (currentScreen !== next) window.scrollTo(0, 0);

            // The plate on the nav bar rides to the active tab; off the three tabs it is lifted off.
            const nav = document.querySelector('.bottom-nav');
            const navIdx = TAB_ORDER.indexOf(tabId);
            if (nav) {
                if (navIdx !== -1) nav.style.setProperty('--nav-i', navIdx);
                nav.classList.toggle('no-plate', navIdx === -1);
            }
            
            if(tabId === 'home-screen') {
                document.getElementById('nav-home').classList.add('active');
                updateDashboard();
            }
            if(tabId === 'library-screen') {
                document.getElementById('nav-library').classList.add('active');
                updateLibraryUI();
            }
            if(tabId === 'history-screen') {
                document.getElementById('nav-history').classList.add('active');
                window.historyDisplayLimit = 3; // NEW: Reset the list to 3 items when entering the tab
                renderHistory();
                if (typeof initChartSelect === 'function') initChartSelect(); 
            }
            if(tabId === 'stats-screen') renderStats(); 
            
            updateBanners();
        }
        // Data management bottom sheet
        window.openDataSheet = function() {
            const overlay = document.getElementById('data-sheet-overlay');
            const sheet = document.getElementById('data-sheet');
            overlay.style.display = 'block';
            sheet.style.display = 'block';
            requestAnimationFrame(() => { sheet.style.transform = 'translateY(0)'; });
            updateGDriveUI(); // Refresh Drive status and TTS toggle when sheet opens
            renderAppearance();
        };
        window.closeDataSheet = function() {
            const sheet = document.getElementById('data-sheet');
            sheet.style.transform = 'translateY(100%)';
            setTimeout(() => {
                document.getElementById('data-sheet-overlay').style.display = 'none';
                sheet.style.display = 'none';
            }, 300);
        };

        // Swipe navigation between main tabs
        (function() {
            const TABS = ['library-screen', 'home-screen', 'history-screen'];
            const WORKOUT_SCREENS = new Set(['workout-screen', 'stats-screen', 'summary-screen']);
            const SWIPE_ZONES = '.hist-swipable, .swipable, .stat-swipable, .swipe-wrapper, .slider-container, .pill-scroll, .spine, .modal-overlay, .bottom-sheet, .bottom-sheet-overlay, #data-sheet, #data-sheet-overlay, [data-no-tab-swipe], #chart-container, input, textarea, select, button, a, [role="button"]';
            let touchStartX = 0, touchStartY = 0, touchStartTime = 0;
            let canSwipeTab = false;
            document.addEventListener('touchstart', function(e) {
                // Card deletion, sheets and form controls own their gestures.
                canSwipeTab = e.touches.length === 1 && !e.target.closest(SWIPE_ZONES);
                if (!canSwipeTab) return;
                touchStartX = e.touches[0].clientX;
                touchStartY = e.touches[0].clientY;
                touchStartTime = Date.now();
            }, { passive: true });
            document.addEventListener('touchend', function(e) {
                if (!canSwipeTab) return;
                canSwipeTab = false;
                const dx = e.changedTouches[0].clientX - touchStartX;
                const dy = e.changedTouches[0].clientY - touchStartY;
                const dt = Date.now() - touchStartTime;
                if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) * 0.8 || dt > 400) return;
                const active = document.querySelector('.app-screen.active');
                if (!active || WORKOUT_SCREENS.has(active.id)) return;
                const idx = TABS.indexOf(active.id);
                if (idx === -1) return;
                if (dx < 0 && idx < TABS.length - 1) switchTab(TABS[idx + 1]);
                if (dx > 0 && idx > 0) switchTab(TABS[idx - 1]);
            }, { passive: true });
            document.addEventListener('touchcancel', () => { canSwipeTab = false; }, { passive: true });
        })();

        document.addEventListener('keydown', function(e) {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            const card = e.target.closest('[role="button"][tabindex="0"]');
            if (!card || e.target !== card || card.matches('button, input, a')) return;
            e.preventDefault();
            if (!e.repeat) card.click();
        });

        function updateLibraryUI() {
            const mainProgram = localStorage.getItem('activeProgram'); 
            
            // NEW: Inject Custom Programs dynamically
            const customFolderContent = document.getElementById('custom-folder-content');
            if (customFolderContent) {
                const customProgs = safeParse('customPrograms', {});
                let html = typeof userProgramsLibraryHtml === 'function' ? userProgramsLibraryHtml() : ''; // scripts/program-editor.js
                html += `<button class="action-btn btn-start" style="padding: 12px; margin-bottom: 10px; font-size: 14px; border-style: dashed;" onclick="startCustomWorkout()">Start an empty workout</button>`;
                html += `<button type="button" class="ws-import" onclick="openWorkoutImport()">${WS_ICONS.import}Import a workout</button>`;

                Object.keys(customProgs).forEach(pid => {
                    const count = workoutExercises(customProgs[pid]).length;
                    html += `
                    <div class="program-card" role="button" tabindex="0" data-program-id="${escapeHtml(pid)}" onclick="startProgram(this.dataset.programId)">
                        <div class="pe-card-row">
                            <h3 class="program-title">${escapeHtml(customProgs[pid].name)}</h3>
                            <span class="pe-card-tools">
                                <button type="button" class="program-delete ws-share-btn" aria-label="Share workout" onclick="event.stopPropagation(); openWorkoutShare(this.closest('.program-card').dataset.programId)">${WS_ICONS.share}</button>
                                <button type="button" class="program-delete" aria-label="Delete custom workout" onclick="event.stopPropagation(); deleteCustomProgram(this.closest('.program-card').dataset.programId)"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>
                            </span>
                        </div>
                        <p class="program-desc">Single workout, ${count} exercise${count === 1 ? '' : 's'}</p>
                    </div>`;
                });
                customFolderContent.innerHTML = html;
            }

            // Sessions of a program in order, with whether each one is done.
            const programSessions = (pid) => {
                if (!db[pid] || !db[pid].weeks) return [];
                return Object.keys(db[pid].weeks).sort((a, b) => a - b).flatMap(w =>
                    Object.keys(db[pid].weeks[w]).sort((a, b) => a - b).map(d =>
                        ({ w, d, done: !!completedDays[`${pid}_w${w}_d${d}`] })));
            };

            // "Running now": the active program, set like the home progress block.
            const runningSlot = document.getElementById('library-running');
            const runningSessions = programSessions(mainProgram);
            const runningNext = runningSessions.find(x => !x.done);
            if (runningSlot) {
                if (mainProgram && runningSessions.length && runningNext) {
                    const card = document.querySelector(`#library-screen .program-card[data-program-id="${CSS.escape(mainProgram)}"]`);
                    // The title's own text, without a Running/Done tag left by an earlier render.
                    const title = card ? [...card.querySelector('.program-title').childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim()
                        : (db[mainProgram].name || mainProgram);
                    const doneCount = runningSessions.filter(x => x.done).length;
                    const weeks = Object.keys(db[mainProgram].weeks).sort((a, b) => a - b);
                    const track = weeks.map(w => `<span class="p-week">${runningSessions.filter(x => x.w === w)
                        .map(x => `<span class="p-dot${x.done ? ' done' : ''}"></span>`).join('')}</span>`).join('');
                    runningSlot.innerHTML = `
                    <button type="button" class="running-card" onclick="startProgram(${escapeHtml(JSON.stringify(mainProgram))})">
                        <span class="running-context">Running now. Next up: week ${escapeHtml(runningNext.w)}, day ${escapeHtml(runningNext.d)}</span>
                        <span class="running-name">${escapeHtml(title)}</span>
                        <span class="progress-track">${track}</span>
                        <span class="running-foot">${doneCount} of ${runningSessions.length} sessions done</span>
                    </button>`;
                } else {
                    runningSlot.innerHTML = '';
                }
            }

            // Every program row: length from the data itself, plus a running / done tag.
            document.querySelectorAll('#library-screen .program-card').forEach(card => {
                const pid = card.dataset.programId;
                if (!pid) return;
                const title = card.querySelector('.program-title');
                if (!title) return;
                card.querySelectorAll('.program-tag, .program-meta, .active-badge, .program-overview-ui').forEach(el => el.remove());
                card.style.borderColor = '';

                const sessions = programSessions(pid);
                // A single workout (Custom_) has no weeks to count; its card says how many exercises.
                if (sessions.length && !pid.startsWith('Custom_')) {
                    const weekCount = Object.keys(db[pid].weeks).length;
                    const perWeek = Math.max(...Object.values(db[pid].weeks).map(days => Object.keys(days).length));
                    card.insertAdjacentHTML('beforeend', `<span class="program-meta"><strong>${weekCount}</strong> wk<small>${perWeek} day${perWeek === 1 ? '' : 's'} a week</small></span>`);
                }
                const finished = sessions.length > 0 && sessions.every(x => x.done);
                const running = pid === mainProgram && !finished;
                card.classList.toggle('is-running', running);
                if (running) title.insertAdjacentHTML('beforeend', ' <span class="program-tag">Running</span>');
                else if (finished) title.insertAdjacentHTML('beforeend', ' <span class="program-tag done">Done</span>');
            });

            // Folder headers count what is inside them.
            document.querySelectorAll('#library-screen details').forEach(folder => {
                const count = folder.querySelector(':scope > summary .folder-count');
                if (!count) return;
                const n = folder.querySelectorAll('.program-card').length;
                count.textContent = n === 1 ? '1 program' : `${n} programs`;
            });
        }

        window.updateBodyweight = function(val) {
            let bw = kgFromEntry(val); // the field is in the lifter's unit
            if (!isNaN(bw) && bw > 0) {
                localStorage.setItem('userBodyweight', bw);
                const bwHist = safeParse('bwHistory', []);
                const today = localDateKey(new Date()); // local date, not UTC — late entries stay on today
                const filtered = bwHist.filter(e => e.d !== today);
                filtered.push({ d: today, w: bw, ts: Date.now() });
                localStorage.setItem('bwHistory', JSON.stringify(filtered));
            } else {
                localStorage.removeItem('userBodyweight');
            }
            renderStats();
        };

        window.updateGender = function(val) {
            localStorage.setItem('userGender', val);
            renderStats();
        };

        window.calculateIPF = function(bw, total, gender) {
            if (!bw || !total || bw <= 0 || total <= 0) return 0;
            // IPF GL Points Formula (Raw)
            const A = gender === 'M' ? 1199.72839 : 610.32796;
            const B = gender === 'M' ? 1025.18162 : 449.24356;
            const C = gender === 'M' ? 0.00921 : 0.01204;
            
            const points = total * 100 / (A - B * Math.exp(-C * bw));
            return parseFloat(points.toFixed(2));
        };

        window.showPRToast = function(exName, weight, reps) {
            const toast = document.getElementById('pr-toast-container');
            const desc = document.getElementById('pr-toast-desc');
            if (!toast || !desc) return;

            desc.innerText = `${exName}: ${kgDisp(weight)}${unitSuffix()} x ${reps}`;
            toast.classList.add('show');
            if (navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 200]); // Special PR Rumble

            setTimeout(() => toast.classList.remove('show'), 4000);
        };

        const INSULTS = [
            "did you forget to eat?",
            "my grandma lifts more than that",
            "the bar is embarrassed for you",
            "impressive — impressively bad",
            "going backwards, nice work",
            "are you okay? like, medically?",
            "the weights miss the old you",
            "bold strategy: getting weaker",
            "coach is watching. silently crying.",
            "not your day, obviously",
            "the chalk is outperforming you",
            "call it a deload. cope.",
            "that's not a lift, that's a suggestion",
            "even your warm-up used to be heavier",
            "maybe try a lighter program",
        ];

        window.showInsultToast = function(exName) {
            const toast = document.getElementById('insult-toast-container');
            const desc = document.getElementById('insult-toast-desc');
            if (!toast || !desc) return;

            desc.innerText = INSULTS[Math.floor(Math.random() * INSULTS.length)];
            toast.classList.add('show');
            if (navigator.vibrate) navigator.vibrate([200, 100, 200]);

            setTimeout(() => toast.classList.remove('show'), 4000);
        };

        // ── Unified backup collection / restore ──────────────────────────────
        // ONE definition of what a backup contains, shared by local export,
        // Gist backup, local import, and Gist restore — so the four can't drift.
        const BACKUP_PREFERENCES = ['appTheme', 'bgMode', 'timerSoundEnabled', 'ttsEnabled', 'officialSBDTotal', 'onboardingSkipped', 'techniqueBody', 'techniqueCues', 'techniqueNotes', 'videoRpeCalibration', 'videoAnalysisArchive', 'weekStart', 'gymBarbellWeightLb'];
        const BACKUP_MIGRATIONS = ['exerciseDB_v1', 'exerciseDB_v2', 'exerciseDB_v3', 'exerciseDB_v4', 'prHistoryRTS_v2', 'actualBestsHistorySync_v2', 'prTimelineStaleSync_v1', 'seededTemplates_v1', 'seededTemplates_v2'];
        const isWorkoutStorageKey = key => /^.+_w\d+_d\d+$/.test(key);
        async function collectBackup(includePictures) {
            flushSessionState();
            const backup = {
                version: APP_VERSION,
                timestamp: new Date().toISOString(),
                activeProgram: localStorage.getItem('activeProgram'),
                activeWorkout: safeParse('activeWorkout', null),
                userBodyweight: localStorage.getItem('userBodyweight'),
                userGender: localStorage.getItem('userGender'),
                preferredUnit: localStorage.getItem('preferredUnit'),
                gymBarbellWeight: localStorage.getItem('gymBarbellWeight'),
                completedDays: safeParse('completedDays', {}),
                global1RMs: safeParse('global1RMs', {}),
                actualBests: safeParse('actualBests', {}),
                prHistory: safeParse('prHistory', {}),
                bwHistory: safeParse('bwHistory', []),
                lastUsedWeights: safeParse('lastUsedWeights', {}),
                equipmentModes: safeParse('equipmentModes', {}),
                equipmentBase: safeParse('equipmentBase', {}),
                customPrograms: safeParse('customPrograms', {}),
                userPrograms: safeParse('userPrograms', {}),
                warmupRoutine: safeParse('warmupRoutine', null),
                gymPlateInventory: safeParse('gymPlateInventory', null),
                gymPlateInventoryLb: safeParse('gymPlateInventoryLb', null),
                programSwaps: {},
                programModes: {},
                programTMs: {},
                workoutSessions: {},
                preferences: {},
                migrations: {},
                workoutHistory: workoutHistoryCache,
            };
            BACKUP_PREFERENCES.forEach(k => { backup.preferences[k] = localStorage.getItem(k); });
            BACKUP_MIGRATIONS.forEach(k => { backup.migrations[k] = localStorage.getItem(k); });
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('programSwaps_')) backup.programSwaps[k] = safeParse(k, {});
                if (k && k.startsWith('programModes_')) backup.programModes[k] = safeParse(k, {});
                if (k && k.startsWith('programTMs_')) backup.programTMs[k] = safeParse(k, {});
                if (k && isWorkoutStorageKey(k)) backup.workoutSessions[k] = safeParse(k, {});
            }
            if (includePictures) backup.progressPictures = await getDB('progressPictures', []);
            return backup;
        }

        // Merge two history arrays by log id — an incoming snapshot can never
        // delete sessions it doesn't know about (fixes the 200-entry-Gist
        // restore silently truncating long histories).
        function mergeHistoryById(existing, incoming) {
            const byId = new Map();
            (existing || []).forEach(h => { if (h && h.id != null) byId.set(String(h.id), h); });
            (incoming || []).forEach(h => { if (h && h.id != null) byId.set(String(h.id), h); });
            return Array.from(byId.values()).sort((a, b) => parseInt(b.id) - parseInt(a.id));
        }

        function validateBackup(data) {
            const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
            const fail = () => { throw new Error('Invalid backup structure. No data was restored.'); };
            if (!isObject(data) || !['workoutHistory', 'actualBests', 'completedDays', 'customPrograms'].some(k => Object.hasOwn(data, k))) fail();
            const maps = ['completedDays', 'global1RMs', 'actualBests', 'prHistory', 'lastUsedWeights', 'equipmentModes', 'equipmentBase', 'customPrograms', 'userPrograms', 'programSwaps', 'programModes', 'programTMs', 'workoutSessions', 'preferences', 'migrations'];
            maps.forEach(k => { if (data[k] != null && !isObject(data[k])) fail(); });
            ['workoutHistory', 'progressPictures', 'bwHistory', 'warmupRoutine', 'gymPlateInventory', 'gymPlateInventoryLb'].forEach(k => {
                if (data[k] != null && !Array.isArray(data[k])) fail();
            });
            ['activeProgram', 'userBodyweight', 'userGender', 'preferredUnit', 'gymBarbellWeight'].forEach(k => {
                if (data[k] != null && !['string', 'number'].includes(typeof data[k])) fail();
            });
            if (data.activeWorkout != null && (!isObject(data.activeWorkout) || !isWorkoutStorageKey(data.activeWorkout.key || ''))) fail();
            for (const [field, validKey] of [['programSwaps', k => k.startsWith('programSwaps_')], ['programModes', k => k.startsWith('programModes_')], ['programTMs', k => k.startsWith('programTMs_')], ['workoutSessions', isWorkoutStorageKey], ['userPrograms', k => k.startsWith('User_')]]) {
                Object.entries(data[field] || {}).forEach(([k, value]) => { if (!validKey(k) || !isObject(value)) fail(); });
            }
            for (const [field, keys] of [['preferences', BACKUP_PREFERENCES], ['migrations', BACKUP_MIGRATIONS]]) {
                Object.entries(data[field] || {}).forEach(([k, value]) => { if (!keys.includes(k) || (value !== null && typeof value !== 'string')) fail(); });
            }
            Object.values(data.prHistory || {}).forEach(entries => { if (!Array.isArray(entries) || entries.some(e => !isObject(e))) fail(); });
            ['workoutHistory', 'progressPictures'].forEach(k => (data[k] || []).forEach(entry => {
                if (!isObject(entry) || !['string', 'number'].includes(typeof entry.id) || String(entry.id).trim() === '') fail();
                if (k === 'workoutHistory' && entry.details != null) {
                    if (!Array.isArray(entry.details)) fail();
                    entry.details.forEach(ex => { if (!isObject(ex) || typeof ex.name !== 'string' || !Array.isArray(ex.sets) || ex.sets.some(set => !isObject(set))) fail(); });
                }
            }));
        }

        async function applyBackup(data) {
            validateBackup(data); // Check the entire file before changing any store.
            flushSessionState();
            const setJSON = (key, val) => { if (val === null) localStorage.removeItem(key); else if (val !== undefined) localStorage.setItem(key, JSON.stringify(val)); };
            const setStr = (key, val) => { if (val === null) localStorage.removeItem(key); else if (val !== undefined) localStorage.setItem(key, val); };
            setJSON('completedDays', data.completedDays);
            setJSON('global1RMs', data.global1RMs);
            setJSON('actualBests', data.actualBests);
            setJSON('prHistory', data.prHistory);
            setJSON('bwHistory', data.bwHistory);
            setJSON('lastUsedWeights', data.lastUsedWeights);
            setJSON('equipmentModes', data.equipmentModes);
            setJSON('equipmentBase', data.equipmentBase);
            setJSON('customPrograms', data.customPrograms);
            // Merged, never replaced: the Gist leaves out copies of built-in programs,
            // so restoring from it must not delete the ones on this phone.
            if (data.userPrograms) setJSON('userPrograms', { ...safeParse('userPrograms', {}), ...data.userPrograms });
            setJSON('warmupRoutine', data.warmupRoutine);
            setJSON('gymPlateInventory', data.gymPlateInventory);
            setJSON('gymPlateInventoryLb', data.gymPlateInventoryLb);
            setJSON('activeWorkout', data.activeWorkout);
            setStr('activeProgram', data.activeProgram);
            setStr('userBodyweight', data.userBodyweight);
            setStr('userGender', data.userGender);
            setStr('preferredUnit', data.preferredUnit);
            setStr('gymBarbellWeight', data.gymBarbellWeight);
            if (data.programSwaps) Object.keys(data.programSwaps).forEach(k => setJSON(k, data.programSwaps[k]));
            if (data.programModes) Object.keys(data.programModes).forEach(k => setJSON(k, data.programModes[k]));
            if (data.programTMs) Object.keys(data.programTMs).forEach(k => setJSON(k, data.programTMs[k]));
            if (data.workoutSessions) Object.keys(data.workoutSessions).forEach(k => setJSON(k, data.workoutSessions[k]));
            if (data.preferences) Object.keys(data.preferences).forEach(k => setStr(k, data.preferences[k]));
            if (data.migrations) Object.keys(data.migrations).forEach(k => setStr(k, data.migrations[k]));
            if (data.workoutHistory && data.workoutHistory.length) {
                const existing = await getDB('workoutHistory', []);
                const merged = mergeHistoryById(existing, data.workoutHistory);
                await setDB('workoutHistory', merged);
                workoutHistoryCache = merged;
            }
            if (data.progressPictures && data.progressPictures.length) {
                const existingPics = await getDB('progressPictures', []);
                await setDB('progressPictures', mergeHistoryById(existingPics, data.progressPictures));
            }
        }

        function fmtRelTime(ts) {
            const mins = Math.floor((Date.now() - ts) / 60000);
            if (mins < 1) return 'just now';
            if (mins < 60) return mins + 'm ago';
            const hrs = Math.floor(mins / 60);
            if (hrs < 24) return hrs + 'h ago';
            const days = Math.floor(hrs / 24);
            return days === 1 ? 'yesterday' : days + ' days ago';
        }

        // ── GitHub Gist Cloud Backup ──────────────────────────────────────────
        window.updateGistUI = function() {
            const pat = localStorage.getItem('gistPAT') || '';
            const gistId = localStorage.getItem('gistId') || '';
            const connected = pat.trim().length > 0;
            const dot = document.getElementById('gdrive-status-dot');
            const txt = document.getElementById('gdrive-status-text');
            const btn = document.getElementById('gdrive-backup-now-btn');
            const inp = document.getElementById('gdrive-client-id-input');
            const restoreRow = document.getElementById('gist-restore-row');
            const idInput = document.getElementById('gist-id-input');
            if (dot) dot.classList.toggle('connected', connected);
            if (txt) txt.innerText = connected ? (gistId ? 'Connected · Gist linked' : 'Token saved') : 'Not connected';
            if (btn) btn.style.display = connected ? 'flex' : 'none';
            if (inp && !inp.value) inp.value = pat;
            if (restoreRow) restoreRow.style.display = connected ? 'block' : 'none';
            if (idInput && gistId && !idInput.value) idInput.value = gistId;
            const ttsBtn = document.getElementById('tts-toggle-btn');
            if (ttsBtn) ttsBtn.innerText = localStorage.getItem('ttsEnabled') === 'false' ? 'Off' : 'On';
            const soundBtn = document.getElementById('timer-sound-toggle-btn');
            if (soundBtn) soundBtn.innerText = localStorage.getItem('timerSoundEnabled') === 'false' ? 'Off' : 'On';

            // Backup cadence indicator — silent-failing backups are the worst kind
            const lastEl = document.getElementById('gist-last-backup');
            if (lastEl) {
                const lastTs = parseInt(localStorage.getItem('lastGistBackup') || '0');
                const errTs = parseInt(localStorage.getItem('lastGistError') || '0');
                let txt = '';
                if (errTs > lastTs) txt = '⚠️ Last backup attempt failed — check your PAT / connection';
                else if (lastTs) {
                    const [heldN, totalN] = (localStorage.getItem('lastGistSessions') || '').split('/').map(Number);
                    const scope = !totalN ? '' : heldN >= totalN ? `, all ${totalN} sessions` : `, newest ${heldN} of ${totalN} sessions`;
                    txt = 'Last backup: ' + fmtRelTime(lastTs) + scope;
                }
                lastEl.innerText = txt;
                lastEl.style.display = txt ? 'block' : 'none';
                lastEl.style.color = errTs > lastTs ? 'var(--danger)' : 'var(--text-muted)';
            }
        };

        function updateGDriveUI() { window.updateGistUI(); }

        window.toggleTimerSound = function() {
            const current = localStorage.getItem('timerSoundEnabled') !== 'false';
            localStorage.setItem('timerSoundEnabled', current ? 'false' : 'true');
            if (current) { clearTimeout(beepParkTimer); parkBeepCtx(); }
            else { unlockBeep(); playBeep(); }   // turning it on previews the ding
            window.updateGistUI();
        };

        window.toggleTTS = function() {
            const current = localStorage.getItem('ttsEnabled') !== 'false';
            localStorage.setItem('ttsEnabled', current ? 'false' : 'true');
            window.updateGistUI();
        };

        const GIST_MAX_CHARS = 8000000;
        const GIST_INCLUDES_PROGRAM_COPIES = false;
        async function gdriveBackup() {
            const pat = localStorage.getItem('gistPAT') || '';
            if (!pat.trim()) return;
            let ok = false, held = '';
            try {
                const backup = await collectBackup(false);
                // The WHOLE history goes up, written compactly (it used to be the newest 200
                // sessions, pretty-printed). Only a backup too big for a Gist is trimmed,
                // oldest sessions first, and the settings sheet then says how many it holds.
                // Large files come back through raw_url on restore.
                // A copy of a built-in (encrypted) program is that program's content in
                // the clear. It stays on the phone and in exported files; it is never
                // uploaded. The lifter's own programs do go up.
                if (!GIST_INCLUDES_PROGRAM_COPIES) {
                    backup.userPrograms = Object.fromEntries(Object.entries(backup.userPrograms || {}).filter(([, prog]) => !(prog && prog.copyOf)));
                }
                let history = workoutHistoryCache.slice();
                let content = JSON.stringify({ ...backup, workoutHistory: history });
                while (content.length > GIST_MAX_CHARS && history.length > 50) {
                    history = history.slice(0, Math.floor(history.length * 0.8));
                    content = JSON.stringify({ ...backup, workoutHistory: history });
                }
                held = history.length + '/' + workoutHistoryCache.length;
                const gistId = localStorage.getItem('gistId') || '';
                const headers = { 'Authorization': `token ${pat}`, 'Content-Type': 'application/json' };
                const body = JSON.stringify({ description: 'Gomu Trainer backup', public: false, files: { 'gomu-trainer-backup.json': { content } } });
                if (gistId) {
                    const resp = await fetch(`https://api.github.com/gists/${gistId}`, { method: 'PATCH', headers, body });
                    ok = resp.ok;
                } else {
                    const resp = await fetch('https://api.github.com/gists', { method: 'POST', headers, body });
                    if (resp.ok) {
                        const data = await resp.json();
                        localStorage.setItem('gistId', data.id);
                        ok = true;
                    }
                }
            } catch(_) {}
            if (ok) {
                localStorage.setItem('lastGistBackup', String(Date.now()));
                localStorage.setItem('lastGistSessions', held);
                localStorage.removeItem('lastGistError');
            } else {
                localStorage.setItem('lastGistError', String(Date.now()));
            }
            window.updateGistUI();
        }

        window.gdriveBackupNow = async function() {
            const btn = document.getElementById('gdrive-backup-now-btn');
            if (btn) { btn.innerText = 'Backing up…'; btn.disabled = true; }
            try { await gdriveBackup(); }
            finally {
                if (btn) { btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg> Backup Now'; btn.disabled = false; }
                window.updateGistUI();
            }
        };

        window.restoreFromGist = async function() {
            const pat = localStorage.getItem('gistPAT') || '';
            if (!pat.trim()) { showNotice('GitHub token needed', 'Add your GitHub PAT first.'); return; }
            const idInput = document.getElementById('gist-id-input');
            const gistId = (idInput && idInput.value.trim()) || localStorage.getItem('gistId') || '';
            if (!gistId) { showNotice('Gist ID needed', 'Enter the Gist ID to restore from.'); return; }
            const restoreBtn = document.querySelector('[onclick="restoreFromGist()"]');
            if (restoreBtn) { restoreBtn.innerText = 'Restoring…'; restoreBtn.disabled = true; }
            try {
                const resp = await fetch(`https://api.github.com/gists/${gistId}`, { headers: { 'Authorization': `token ${pat}` } });
                if (!resp.ok) { showNotice('Restore failed', 'Could not fetch the gist. Check your PAT and Gist ID.'); return; }
                const data = await resp.json();
                const file = data.files?.['gomu-trainer-backup.json'];
                let content = file?.content;
                if (file?.truncated) {
                    if (!file.raw_url) throw new Error('The backup is truncated and has no download URL.');
                    const raw = await fetch(file.raw_url);
                    if (!raw.ok) throw new Error('Could not download the complete backup.');
                    content = await raw.text();
                }
                if (!content) { showNotice('Restore failed', 'No backup file found in this gist.'); return; }
                const backup = JSON.parse(content);
                await applyBackup(backup); // full restore; history merged by id, never truncated
                localStorage.setItem('gistId', gistId);
                await showNotice('Restored', 'Your backup is back in place. The app will reload.', 'Reload');
                window.location.reload();
            } catch(e) {
                showNotice('Restore failed', e.message);
            } finally {
                if (restoreBtn) { restoreBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="8 17 12 21 16 17"/><line x1="12" y1="3" x2="12" y2="21"/></svg> Restore from Gist'; restoreBtn.disabled = false; }
            }
        };

        window.isNoPlateExercise = function(name) {
            if (!name) return false;
            return /dumbbell|dumbell|\bdb\b|cable|machine/i.test(name);
        };

        window.isBodyweightExercise = function(name) {
            if (!name) return false;
            return /pull[-\s]?up|chin[-\s]?up|dip/i.test(name);
        };
        // Lowest load a bodyweight lift can be given: in BW mode a band or the assisted
        // machine takes weight OFF (negative load), never more than the lifter weighs.
        function bwLoadFloor(exName, bw) {
            return getEquipmentMode(exName) === 'bw' ? -bw : 0;
        }
        // The ± button in a BW load field: assisted <-> weighted. Android's decimal
        // keypad often has no minus key, so this is how a negative load gets typed.
        window.flipLoadSign = function(e, inputId) {
            e.stopPropagation();
            const input = document.getElementById(inputId);
            if (!input || input.disabled) return;
            const kg = loadFieldKg(input);
            if (!kg) { input.focus(); return; }
            setLoadField(input, -kg);
            saveSessionState(inputId.replace(/_load$/, '_typed'), true);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };

        window.getEquipmentMode = function(exName) {
            const modes = safeParse('equipmentModes', {});
            const key = normalizeExName(exName);
            if (modes[key]) return modes[key];
            // Auto-detect default from exercise name
            // Pull-ups, chin-ups, dips: the load field is weight ADDED to bodyweight.
            if (isBodyweightExercise(exName)) return 'bw';
            if (/dumbbell|dumbell|\bdb\b/i.test(exName)) return '1db';
            if (/cable|machine|pulldown|lat pull|tricep push|face pull/i.test(exName)) return 'cable';
            return 'bb';
        };

        window.setEquipmentMode = function(exName, mode) {
            const modes = safeParse('equipmentModes', {});
            modes[normalizeExName(exName)] = mode;
            localStorage.setItem('equipmentModes', JSON.stringify(modes));
            renderWorkout();
        };

        window.cycleEquipmentMode = function(exName) {
            // 'plate' = plate-loaded on both sides over its own empty weight (machines,
            // specialty bars); 'plate1' = loaded on ONE side only (landmine).
            const order = ['bb', 'plate', 'plate1', '1db', '2db', 'cable'];
            if (isBodyweightExercise(exName)) order.unshift('bw');
            const current = getEquipmentMode(exName);
            const next = order[(order.indexOf(current) + 1) % order.length];
            setEquipmentMode(exName, next);
        };

        // Empty weight of a plate-loaded machine / specialty bar / landmine, per canonical
        // exercise, in kg like every stored load. Missing = not set yet (counts as 0).
        function hasEquipmentBase(exName) {
            return Object.hasOwn(safeParse('equipmentBase', {}), normalizeExName(exName));
        }
        function getEquipmentBaseKg(exName) {
            const v = parseFloat(safeParse('equipmentBase', {})[normalizeExName(exName)]);
            return v > 0 ? v : 0;
        }
        // The "Empty 40 kg" chip beside the equipment chip. Blank clears it.
        window.editEquipmentBase = async function(exName) {
            const what = getEquipmentMode(exName) === 'plate1' ? 'The bar on the landmine' : 'The machine or bar';
            const has = hasEquipmentBase(exName);
            const current = has ? entryFromKg(getEquipmentBaseKg(exName)) : '';
            const v = await askValue({ title: 'Empty weight', context: `${exName}. ${what} with no plates loaded.`, value: current, suffix: unitSuffix(), placeholder: '0', clearText: has ? 'Clear' : '' });
            if (v === null) return;
            const store = safeParse('equipmentBase', {});
            const key = normalizeExName(exName);
            const kg = kgFromEntry(v);
            if (v.trim() === '' || isNaN(kg) || kg < 0) delete store[key]; else store[key] = parseFloat(kg.toFixed(3));
            localStorage.setItem('equipmentBase', JSON.stringify(store));
            renderWorkout();
        };

        window.roundForEquipment = function(weight, exName) {
            const mode = getEquipmentMode(exName);
            // Machine / landmine: what can be built is the empty weight plus whole steps of the
            // smallest active plate on each loaded side (an odd 37 kg sled must stay odd).
            if (mode === 'plate' || mode === 'plate1') {
                const cfg = plateLoading(exName);
                const sizes = getActivePlates().filter(p => p.active).map(p => p.w);
                const step = cfg.sides * (sizes.length ? Math.min(...sizes) : (isLbs() ? 2.5 : 1.25));
                const inUnit = isLbs() ? weight * LB_PER_KG : weight;
                const built = cfg.base + Math.max(0, Math.round((inUnit - cfg.base) / step)) * step;
                return isLbs() ? Math.round(built / LB_PER_KG * 1000) / 1000 : Math.round(built * 1000) / 1000;
            }
            // Pounds: round the POUND value (5 lb on a bar or one dumbbell, 10 lb for a
            // pair, 1 lb on a stack) and hand back kg, like every other load in the app.
            if (isLbs()) {
                const step = mode === '2db' ? 10 : mode === 'cable' ? 1 : 5;
                return Math.round(Math.round(weight * LB_PER_KG / step) * step / LB_PER_KG * 1000) / 1000;
            }
            switch (mode) {
                case '1db':  return Math.round(weight / 2) * 2;
                case '2db':  return Math.round(weight / 4) * 4;
                case 'cable': return parseFloat(weight.toFixed(1));
                default:     return Math.round(weight / 2.5) * 2.5;
            }
        };

        function updateDashboard() {
            syncWakeLock();
            const heroEmpty = document.getElementById('hero-empty');
            const heroResume = document.getElementById('hero-resume');
            
            const progContainer = document.getElementById('dash-progress-container');
            const progFill = document.getElementById('dash-progress-fill');
            const progText = document.getElementById('dash-progress-text');

            // The True Active Program
            let mainProgram = localStorage.getItem('activeProgram');
            if (activeWorkout && activeWorkout.program) {
                mainProgram = activeWorkout.program;
            }

            // --- PROGRESS BAR LOGIC ---
            if (mainProgram && db[mainProgram] && !mainProgram.startsWith('Custom_')) {
                let totalDays = 0;
                let doneDays = 0;
                Object.keys(db[mainProgram].weeks).forEach(w => {
                    Object.keys(db[mainProgram].weeks[w]).forEach(d => {
                        totalDays++;
                        if (completedDays[`${mainProgram}_w${w}_d${d}`]) doneDays++;
                    });
                });
                
                if (totalDays > 0) {
                    progContainer.style.display = 'block';
                    progText.innerText = `${doneDays} of ${totalDays}`;
                    // One group per week, so the dots read as the block's actual structure.
                    const track = progFill ? progFill.parentElement : progContainer.querySelector('.progress-track');
                    if (track) track.innerHTML = Object.keys(db[mainProgram].weeks).sort((x, y) => x - y).map(w =>
                        `<div class="p-week" title="Week ${w}">${Object.keys(db[mainProgram].weeks[w]).sort((x, y) => x - y).map(d =>
                            `<div class="p-dot${completedDays[`${mainProgram}_w${w}_d${d}`] ? ' done' : ''}"></div>`).join('')}</div>`).join('');
                    
                    // --- NEW: INTERACTIVE QUICK OVERVIEW ---
                    progContainer.style.cursor = 'pointer';
                    progContainer.onclick = window.openProgramOverview;
                    
                    // Safely rename "CURRENT BLOCK" to "CURRENT PROGRAM"
                    progContainer.querySelectorAll('*').forEach(el => {
                        el.childNodes.forEach(child => {
                            if (child.nodeType === Node.TEXT_NODE && child.nodeValue.includes('CURRENT BLOCK')) {
                                child.nodeValue = child.nodeValue.replace('CURRENT BLOCK', 'CURRENT PROGRAM');
                            }
                        });
                    });

                } else {
                    progContainer.style.display = 'none';
                }
            } else {
                progContainer.style.display = 'none';
            }

            // --- HERO CARD LOGIC ---
            if (mainProgram && !activeWorkout && db[mainProgram] && !mainProgram.startsWith('Custom_')) {
                let nextW = null, nextD = null;
                const weeks = Object.keys(db[mainProgram].weeks).sort((a,b) => a - b);
                for (let w of weeks) {
                    const days = Object.keys(db[mainProgram].weeks[w]).sort((a,b) => a - b);
                    for (let d of days) {
                        if (!completedDays[`${mainProgram}_w${w}_d${d}`]) {
                            nextW = w;
                            nextD = d;
                            break;
                        }
                    }
                    if (nextW) break;
                }
                
                heroEmpty.style.display = 'none';
                heroResume.style.display = 'block';
                heroResume.classList.remove('in-progress');

                const btn = heroResume.querySelector('.hero-btn');

                if (nextW && nextD) {
                    renderHeroLift(mainProgram, nextW, nextD, `Week ${nextW}, day ${nextD} of ${db[mainProgram].name}`);
                    btn.innerText = `Go to week ${nextW}, day ${nextD}`;

                    heroResume.onclick = () => {
                        currentProgram = mainProgram; // Sync viewed program
                        selectedWeek = nextW;
                        selectedDay = nextD;
                        updateLibraryUI();
                        renderWeekPills();
                        renderDayPills();
                        switchTab('workout-screen');
                        renderWorkout();
                        
                        // FIX: Scroll to top for fresh workouts so you see the Warm-Up routine!
                        setTimeout(() => {
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                        }, 150);
                    };
                } else {
                    document.getElementById('hero-program-detail').innerText = db[mainProgram].name;
                    document.getElementById('hero-lift').innerHTML = `<h2 class="hero-lift-name">Program complete</h2><p class="hero-then">Every session in this block is logged.</p>`;
                    btn.innerText = 'Restart program';
                    
                    heroResume.onclick = () => {
                        currentProgram = mainProgram;
                        clearCurrentProgram(); 
                    };
                }
                
            } else if (activeWorkout && db[activeWorkout.program]) {
                heroEmpty.style.display = 'none';
                heroResume.style.display = 'block';
                heroResume.classList.add('in-progress');
                renderHeroLift(activeWorkout.program, activeWorkout.week, activeWorkout.day,
                    `In progress: week ${activeWorkout.week}, day ${activeWorkout.day} of ${db[activeWorkout.program].name}`);
                const btn = heroResume.querySelector('.hero-btn');
                btn.innerText = 'Resume workout';
                
                heroResume.onclick = () => resumeWorkout();
            } else {
                heroResume.style.display = 'none';
                heroEmpty.style.display = 'block';
                updateLibraryUI();
            }

            renderDeloadHint();
            updateAnalytics();
        }

        // Home hero: the day's first lift and its first prescribed set, loaded with the
        // same priority as renderWorkout's preload (TM % -> RPE via RTS -> % of 1RM).
        function heroPrescription(programId, ex, block) {
            const amrapAll = blockIsAllAmrap(block);
            const count = block.durationMin ? `${block.sets} × ${block.durationMin} min`
                : `${block.sets} × ${amrapAll ? 'AMRAP' : block.reps}`;
            let load = 0;
            const tm = getPercentageTrainingMax(ex, programId);
            const r1 = getResolved1RM(ex.name);
            if (block.pct && tm !== null) {
                if (tm > 0) load = roundForEquipment(tm * block.pct, ex.name);
            } else if (block.targetRpe && r1 > 0 && !amrapAll && !block.durationMin) {
                const pct = rtsPct(block.targetRpe, block.reps) || 0;
                if (pct > 0) load = roundForEquipment(r1 * pct, ex.name);
            } else if (block.pct && r1 > 0) {
                load = roundForEquipment(r1 * block.pct, ex.name);
            }
            return { count, load };
        }

        function renderHeroLift(programId, w, d, context) {
            document.getElementById('hero-program-detail').innerText = context;
            const el = document.getElementById('hero-lift');
            const key = `${programId}_w${w}_d${d}`;
            const exs = getActiveExercises(programId, w, d, key)
                .filter(ex => !ex.isDeleted && Array.isArray(ex.blocks) && ex.blocks.some(b => !b._deleted));
            if (!exs.length) { el.innerHTML = `<h2 class="hero-lift-name">Rest day</h2>`; return; }
            // The day's headline is the TOP SET of its first main lift: among that lift's
            // `top` blocks (or all its blocks if none are tagged), the heaviest prescription.
            const lift = exs.find(ex => ex.type === 'main') || exs[0];
            const blocks = lift.blocks.filter(b => !b._deleted);
            const tops = blocks.filter(b => b.type === 'top');
            let rx = null;
            (tops.length ? tops : blocks).forEach(b => {
                const cand = heroPrescription(programId, lift, b);
                if (!rx || cand.load > rx.load) rx = cand;
            });
            const loadHtml = rx.load > 0 ? ` <span class="hero-at">@</span> <span class="hero-load">${kgDisp(rx.load)} ${unitSuffix()}</span>` : '';
            const rest = exs.filter(ex => ex !== lift).map(ex => escapeHtml(ex.name));
            const barHtml = rx.load > 0 && getEquipmentMode(lift.name) === 'bb' ? loadedBarSvg(rx.load) : '';
            // Plates slide on only when the bar actually changes, not on every dashboard refresh.
            const barKey = barHtml ? `${lift.name}|${rx.load}` : '';
            const animate = barKey && el.dataset.barKey !== barKey;
            el.dataset.barKey = barKey;
            // Long names drop a size so the bar keeps its column on the right.
            const nameCls = lift.name.length > 12 ? 'hero-lift-name long' : 'hero-lift-name';
            el.innerHTML = `
                <div class="hero-top${barHtml ? ' has-bar' : ''}">
                    <div class="hero-text">
                        <h2 class="${nameCls}">${escapeHtml(lift.name)}</h2>
                        <div class="hero-rx">${rx.count}${loadHtml}</div>
                    </div>
                    ${barHtml ? `<div class="loaded-bar${animate ? ' loading' : ''}">${barHtml}</div>` : ''}
                </div>
                ${rest.length ? `<p class="hero-then">Also today: ${rest.join(', ')}</p>` : ''}`;
        }

        // Side-on view of the END of the bar, loaded for `weight`: a short stretch of
        // shaft fading in, the inner collar flange, then the (thicker) sleeve carrying the
        // per-side plates (same breakdown and colours as the plate strip), a lock collar,
        // a short stub of bare sleeve and the end cap. The sleeve is only as long as the
        // load needs, so it always reads as a bar end, not a pipe through plates.
        // Plate heights match a powerlifting gym: 25 down to 5 kg are all full diameter,
        // only the 2.5 and 1.25 change size. No numbers on the plates: the colour is the code.
        // Thickness is exaggerated so small plates read.
        function loadedBarSvg(weight) {
            const DIAM = { 25: 450, 20: 450, 15: 450, 10: 450, 5: 450, 2.5: 190, 1.25: 160 };
            const THICK = { 25: 17, 20: 15, 15: 13, 10: 11, 5: 9, 2.5: 8, 1.25: 6 };
            const H = 108, CY = 54, PX_PER_MM = 104 / 450, gap = 1.5;
            const SHAFT = 26, FLANGE = 7, RING = 3, COLLAR = 8, STUB = 12, CAP = 3, MAX_PLATES_W = 112;
            const plates = platesPerSide(weight);
            const raw = plates.reduce((t, p) => t + (THICK[plateSize(p)] || 8) + gap, 0);
            const squeeze = raw > MAX_PLATES_W ? MAX_PLATES_W / raw : 1; // very heavy bars: thinner plates
            const sleeveX = SHAFT + FLANGE + RING;
            let x = sleeveX + 2;
            const plateSvg = plates.map((p, i) => {
                const t = (THICK[plateSize(p)] || 8) * squeeze;
                const h = (DIAM[plateSize(p)] || 150) * PX_PER_MM;
                // Near-black plates (2.5 / 1.25 kg by default) get a light rim so they read on a dark page.
                const hex = String(p.c).replace('#', '');
                const lum = hex.length === 6 ? (0.2126 * parseInt(hex.slice(0, 2), 16) + 0.7152 * parseInt(hex.slice(2, 4), 16) + 0.0722 * parseInt(hex.slice(4, 6), 16)) / 255 : 1;
                const g = `<g class="lb-plate${lum < 0.3 ? ' dark' : ''}" style="--i:${i}"><rect x="${x.toFixed(1)}" y="${(CY - h / 2).toFixed(1)}" width="${t.toFixed(1)}" height="${h.toFixed(1)}" rx="2" fill="${p.c}"/></g>`;
                x += t + gap;
                return g;
            }).join('');
            const collarX = x + 0.5;
            const collar = plates.length
                ? `<g class="lb-plate" style="--i:${plates.length}"><rect x="${collarX.toFixed(1)}" y="${CY - 15}" width="${COLLAR}" height="30" rx="2" class="lb-collar"/></g>`
                : '';
            const sleeveEnd = (plates.length ? collarX + COLLAR : sleeveX + 40) + STUB;
            const W = Math.ceil(sleeveEnd + CAP + 1);
            const SCALE = 0.82; // drawn at 104 px plates, shown a touch smaller so heavy bars leave room for the text
            return `<svg viewBox="0 0 ${W} ${H}" width="${(W * SCALE).toFixed(1)}" height="${(H * SCALE).toFixed(1)}" role="img" aria-label="${plates.length ? `Bar loaded with ${plates.map(p => p.w).join(', ')} ${unitSuffix()} per side` : 'Empty bar'}">
                <defs><linearGradient id="lb-fade" x1="0" x2="1"><stop offset="0" stop-color="#8b8b93" stop-opacity="0"/><stop offset="1" stop-color="#8b8b93"/></linearGradient></defs>
                <rect x="0" y="${CY - 2.5}" width="${SHAFT + 1}" height="5" fill="url(#lb-fade)"/>
                <rect x="${SHAFT}" y="${CY - 20}" width="${FLANGE}" height="40" rx="1.5" class="lb-metal"/>
                <rect x="${SHAFT + FLANGE}" y="${CY - 12}" width="${RING}" height="24" class="lb-ring"/>
                <rect x="${sleeveX}" y="${CY - 8}" width="${(sleeveEnd - sleeveX).toFixed(1)}" height="16" rx="1" class="lb-sleeve"/>
                <rect x="${sleeveEnd.toFixed(1)}" y="${CY - 9}" width="${CAP}" height="18" rx="1.5" class="lb-cap"/>
                ${plateSvg}${collar}
            </svg>`;
        }

        // Deload nudge: the drift indicator already computes per-lift fatigue —
        // when 2+ main lifts trend down together, surface it instead of leaving it passive.
        function renderDeloadHint() {
            const el = document.getElementById('deload-hint');
            if (!el) return;
            const dismissed = parseInt(localStorage.getItem('deloadHintDismissed') || '0');
            if (Date.now() - dismissed < 7 * 86400000) { el.style.display = 'none'; return; }
            const mains = ['Squat', 'Bench Press', 'Deadlift'];
            const fatiguing = mains.filter(n => { const d = getRpeDrift(n); return d && d.dir === 'down'; });
            if (fatiguing.length >= 2) {
                el.innerHTML = `
                <div style="display:flex;align-items:center;gap:12px;background:var(--card);border:1px solid var(--border);border-left:3px solid var(--danger);border-radius:12px;padding:14px 16px;margin-bottom:15px;">
                    <span style="font-size:20px;flex-shrink:0;">🪫</span>
                    <div style="flex:1;min-width:0;">
                        <div style="font-size:13px;font-weight:800;color:var(--text-main);">Fatigue building</div>
                        <div style="font-size:12px;color:var(--text-muted);line-height:1.4;">${fatiguing.join(' and ')} e1RM${fatiguing.length > 1 ? 's are' : ' is'} trending down across recent sessions. Consider a lighter day or extra rest.</div>
                    </div>
                    <button onclick="dismissDeloadHint()" style="background:none;border:none;color:var(--text-muted);font-size:18px;cursor:pointer;padding:4px;flex-shrink:0;">×</button>
                </div>`;
                el.style.display = 'block';
            } else {
                el.style.display = 'none';
            }
        }

        window.dismissDeloadHint = function() {
            localStorage.setItem('deloadHintDismissed', String(Date.now()));
            const el = document.getElementById('deload-hint');
            if (el) el.style.display = 'none';
        };

        window.skipOnboarding = function() {
            // Without this the modal had no exit: leaving any one field blank meant
            // it reappeared on every single launch, forever.
            localStorage.setItem('onboardingSkipped', '1');
            document.getElementById('onboarding-modal').style.display = 'none';
        };

        function checkOnboarding() {
            if (localStorage.getItem('onboardingSkipped')) return;
            let saved1RMs = safeParse('global1RMs', {});
            if (!saved1RMs['Squat'] || !saved1RMs['Bench Press'] || !saved1RMs['Deadlift']) {
                document.getElementById('ob-sq').value = '';
                document.getElementById('ob-bp').value = '';
                document.getElementById('ob-dl').value = '';
                document.querySelectorAll('#onboarding-modal label').forEach(l => { l.textContent = l.textContent.replace(/\((kg|lbs)\)/, `(${unitSuffix()})`); });
                document.getElementById('onboarding-modal').style.display = 'flex';
            }
        }

        function saveOnboarding() {
            let sq = kgFromEntry(document.getElementById('ob-sq').value);
            let bp = kgFromEntry(document.getElementById('ob-bp').value);
            let dl = kgFromEntry(document.getElementById('ob-dl').value);
            
            let saved1RMs = safeParse('global1RMs', {});
            if(sq) saved1RMs['Squat'] = sq;
            if(bp) saved1RMs['Bench Press'] = bp;
            if(dl) saved1RMs['Deadlift'] = dl;
            
            localStorage.setItem('global1RMs', JSON.stringify(saved1RMs));
            localStorage.setItem('onboardingSkipped', '1');
            document.getElementById('onboarding-modal').style.display = 'none';
            updateDashboard(); 
        }

        // ── Exercise Database ────────────────────────────────────────────────
        // Canonical identity for exercises that appear under different names across
        // programs. Key: lowercased alias → Value: canonical display name. Names not
        // listed here are their own canonical name. Canonical names keep the
        // "(bench)/(squat)/(deadlift)" suffix where it exists so the variation→parent
        // 1RM link keeps working. Distinct training variations (pause vs touch-and-go,
        // grip widths, tempos, RDL vs stiff-leg) are deliberately NOT merged.
        // tools/check_exercise_names.py flags unmapped near-duplicates when injecting
        // a new program.
        const EXERCISE_ALIASES = {
            // Big 3
            'bench': 'Bench Press', 'bench press': 'Bench Press', 'bench press (barbell)': 'Bench Press', 'bench (backoffs)': 'Bench Press',
            'barbell bench': 'Bench Press', 'barbell bench press': 'Bench Press', 'bench (barbell)': 'Bench Press',
            'squat': 'Squat', 'squat (barbell)': 'Squat',
            'deadlift': 'Deadlift', 'deadlift (barbell)': 'Deadlift',
            // Pause bench variants
            '2ct pause bench': '2Ct Pause (bench)', '2-count pause bench (bench)': '2Ct Pause (bench)', '2-count pause bench (backoffs)': '2Ct Pause (bench)',
            '3ct pause bench': '3-Count Pause Bench (bench)', '3-count pause bench (backoffs)': '3-Count Pause Bench (bench)',
            '2ct pause close grip bench': '2Ct Pause Close Grip (bench)', '2ct pause close grip (bench)': '2Ct Pause Close Grip (bench)',
            '2ct pause (deadlift)': '2Ct Pause (deadlift)',
            'pause (squat)': '2-Count Pause (squat)',
            // Backoff-slot duplicates fold into their parent lift
            'close grip (backoffs)': 'Close Grip (bench)',
            'close grip bench': 'Close Grip (bench)',
            '1-board (backoffs)': '1-Board (bench)',
            // Bench variations
            'larsen press': 'Larsen Press (bench)', 'larsen press (barbell)': 'Larsen Press (bench)',
            'spoto press': 'Spoto (bench)', 'spoto press (bench)': 'Spoto (bench)',
            'db bench': 'Dumbbell Bench', 'bench press (dumbbell)': 'Dumbbell Bench', 'dumbbell flat (bench)': 'Dumbbell Bench',
            'chest machine': 'Machine Chest Press',
            // Squat variations
            'high bar squat (barbell)': 'High Bar (squat)',
            'tempo squat 3:1:3': 'Tempo 3:1:3 (squat)',
            'leg press / belt squat / hack squat (squat)': 'Leg Press', 'leg press/belt squat/hack squat (squat)': 'Leg Press',
            // Deadlift variations
            'halting deadlift': 'Halt Deadlift (deadlift)',
            'dumbbell romanian deadlift': 'Dumbbell Romanian (deadlift)', 'dumbbell rdl (deadlift)': 'Dumbbell Romanian (deadlift)',
            'single leg romanian deadlift': 'Single Leg RDL (deadlift)',
            // Overhead pressing
            'overhead press': 'Overhead Press (bench)',
            'seated overhead press': 'Seated BB OHP (bench)', 'seated strict press': 'Seated BB OHP (bench)',
            'dumbbell military press': 'Dumbbell Overhead Press', 'shoulder press (dumbbell)': 'Dumbbell Overhead Press',
            // Rows & pulls
            'one-arm dumbbell row': '1-Arm DB Row', 'one-arm dumbell row': '1-Arm DB Row', 'dumbbell row': '1-Arm DB Row',
            'barbell bent over row': 'Barbell Row', 'strict bent barbell row': 'Barbell Row',
            'lat pull down': 'Lat Pulldown', 'lat pulldowns': 'Lat Pulldown',
            'close grip lat pulldowns': 'Close Grip Lat Pulldown', 'lat pulldown (close grip)': 'Close Grip Lat Pulldown',
            'pullups': 'Pull-Up', 'pull-up (bodyweight)': 'Pull-Up', 'pull-up (deadlift)': 'Pull-Up',
            // Arms & shoulders
            'tricep pushdowns': 'Triceps Pushdown', 'tricep pushdown (cable)': 'Triceps Pushdown',
            'cable biceps': 'Cable Biceps Curl',
            'db hammer curls': 'Hammer Curl',
            'db lateral raise': 'Dumbbell Lateral Raises', 'lateral delt work': 'Dumbbell Lateral Raises',
            // Legs & posterior
            'leg curls': 'Leg Curl', 'hamstring curl': 'Leg Curl', 'hamstring curls': 'Leg Curl',
            'leg extension': 'Leg Extension',
            'back extension (weighted)': 'Low Back Extension',
            'db lunges': 'Lunges'
        };

        window.normalizeExName = function(name) {
            if (!name) return name;
            return EXERCISE_ALIASES[name.toLowerCase().trim()] || name;
        };

        // One-time migration: re-key all name-indexed stores under canonical names so
        // data logged under aliases (e.g. "Dumbbell Military Press" vs "Shoulder Press
        // (Dumbbell)") merges into one record. IndexedDB history stays raw — it is
        // canonicalized at read time (charts, PR rebuild).
        function migrateExerciseDB() {
            if (localStorage.getItem('exerciseDB_v4')) return;

            // actualBests: highest e1RM wins per canonical name
            const bests = safeParse('actualBests', {});
            const newBests = {};
            Object.keys(bests).forEach(k => {
                const c = normalizeExName(k);
                if (!newBests[c] || (bests[k].e1rm || 0) > (newBests[c].e1rm || 0)) newBests[c] = bests[k];
            });
            localStorage.setItem('actualBests', JSON.stringify(newBests));

            // prHistory: concat alias timelines, re-derive the chronological running-max
            // progression (a timeline is "PRs over time"). Entries with a form video are
            // kept even if they fall off the merged progression.
            const hist = safeParse('prHistory', {});
            const merged = {};
            Object.keys(hist).forEach(k => {
                const c = normalizeExName(k);
                merged[c] = (merged[c] || []).concat(hist[k] || []);
            });
            Object.keys(merged).forEach(c => {
                const entries = merged[c].sort((a, b) => (a.date || 0) - (b.date || 0));
                let runMax = 0;
                merged[c] = entries.filter(e => {
                    if ((e.e1rm || 0) > runMax + 0.01) { runMax = e.e1rm; return true; }
                    return !!e.videoUrl;
                }).slice(-30);
            });
            localStorage.setItem('prHistory', JSON.stringify(merged));

            // global1RMs: higher manual override wins
            const rms = safeParse('global1RMs', {});
            const newRms = {};
            Object.keys(rms).forEach(k => {
                const c = normalizeExName(k);
                if (!newRms[c] || rms[k] > newRms[c]) newRms[c] = rms[k];
            });
            localStorage.setItem('global1RMs', JSON.stringify(newRms));

            // lastUsedWeights + equipmentModes + equipmentBase: an entry already stored under the
            // canonical name wins; otherwise first alias seen.
            ['lastUsedWeights', 'equipmentModes', 'equipmentBase'].forEach(storeKey => {
                const store = safeParse(storeKey, {});
                const out = {};
                Object.keys(store).forEach(k => { if (normalizeExName(k) === k) out[k] = store[k]; });
                Object.keys(store).forEach(k => { const c = normalizeExName(k); if (!(c in out)) out[c] = store[k]; });
                localStorage.setItem(storeKey, JSON.stringify(out));
            });

            const calibration = safeParse('videoRpeCalibration', []);
            if (Array.isArray(calibration) && calibration.length) {
                localStorage.setItem('videoRpeCalibration', JSON.stringify(calibration.map(sample =>
                    sample && typeof sample.exercise === 'string' ? { ...sample, exercise: normalizeExName(sample.exercise) } : sample)));
            }
            localStorage.setItem('exerciseDB_v4', '1');
        }
        migrateExerciseDB();

        // Parent-lift fallback. This used to substring-match, so "Dumbbell Bench"
        // inherited the full BARBELL bench 1RM and "Single Leg RDL (deadlift)"
        // inherited the full deadlift — the app then preloaded those numbers into
        // the load field. Now only a trailing "(bench)" / "(squat)" / "(deadlift)"
        // parenthetical, which is the app's explicit variation marker, inherits;
        // and the variation-% modal is the way to tune it.
        const SBD_PARENTS = { bench: 'Bench Press', squat: 'Squat', deadlift: 'Deadlift' };

        function getResolved1RM(exName) {
            const saved1RMs = safeParse('global1RMs', {});
            const normName = normalizeExName(exName);
            if (saved1RMs[normName]) return saved1RMs[normName];

            // Exact SBD name.
            const exact = SBD_PARENTS[String(normName).toLowerCase()];
            if (exact) return saved1RMs[exact] || 0;

            // Explicit variation marker: "Larsen Press (bench)" -> Bench Press.
            const pm = String(normName).match(/\(([^()]+)\)\s*$/);
            if (pm) {
                const parent = SBD_PARENTS[pm[1].trim().toLowerCase()];
                if (parent) return saved1RMs[parent] || 0;
            }

            return 0;
        }

        // Percentage programs may prescribe a training max of a different lift.
        // Read that exact lift: OHP must never inherit the bench 1RM, and front
        // squats prescribed from back squat must ignore a front-squat override.
        function getPercentageTrainingMax(ex, programId = currentProgram) {
            if (!ex.percentageReference || !ex.trainingMaxFactor) return null;
            if (ex._originalName && ex.name !== ex._originalName) return null;
            return getProgramTrainingMax(programId, ex.percentageReference, ex.trainingMaxFactor);
        }

        // programTMs_${programId} = { tms: { [ref]: { tm, seed } }, log: { [workoutKey]: { [ref]: kg } } }.
        // A progressed TM is kept per program so it never rewrites the global 1RM other
        // programs read. `seed` is the reference 1RM it grew from: entering a different
        // 1RM in Stats is a manual override and restarts the TM from that value.
        function getProgramTrainingMax(programId, reference, factor) {
            const refName = normalizeExName(reference);
            const seed = Number(safeParse('global1RMs', {})[refName]);
            const hasSeed = Number.isFinite(seed) && seed > 0;
            const saved = safeParse(`programTMs_${programId}`, {}).tms?.[refName];
            if (saved && saved.tm > 0 && (!hasSeed || saved.seed === seed)) return saved.tm;
            return hasSeed ? seed * factor : 0;
        }

        // Writes a reference 1RM from the workout screen (the e1RM cell). Any program
        // training max that was grown from the old value is re-seeded to the new one, so
        // its progress survives: only an edit in Stats (updateManual1RM) restarts a
        // training max. Returns [storeKey, oldSeed] pairs so the tap can be undone.
        function setReference1RM(exName, kg) {
            const rms = safeParse('global1RMs', {});
            const old = Number(rms[exName]);
            rms[exName] = kg;
            localStorage.setItem('global1RMs', JSON.stringify(rms));
            const keys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith('programTMs_')) keys.push(k);
            }
            const touched = [];
            keys.forEach(k => {
                const store = safeParse(k, {});
                const entry = store.tms && store.tms[exName];
                // Only a training max that was live: its seed matched the old 1RM.
                if (entry && entry.tm > 0 && (!(old > 0) || entry.seed === old)) {
                    touched.push([k, entry.seed]);
                    entry.seed = kg;
                    localStorage.setItem(k, JSON.stringify(store));
                }
            });
            return touched;
        }
        function restoreReference1RM(exName, oldKg, touched) {
            const rms = safeParse('global1RMs', {});
            if (oldKg > 0) rms[exName] = oldKg; else delete rms[exName];
            localStorage.setItem('global1RMs', JSON.stringify(rms));
            (touched || []).forEach(([k, seed]) => {
                const store = safeParse(k, {});
                if (store.tms && store.tms[exName]) { store.tms[exName].seed = seed; localStorage.setItem(k, JSON.stringify(store)); }
            });
        }

        // Exercises carrying `tmProgression: { block, steps, also }` move their reference
        // TM from the reps logged on that 1-based block's set: the largest step whose
        // rep threshold was met wins (steps = [[minReps, kg], ...]). `also` moves other
        // references by a fraction of that increase (nSuns OHP follows bench).
        // Re-finishing a day reverts what that day applied before, so a redo never stacks.
        function applyTrainingMaxProgression(programId, key, exercises, savedSession) {
            const storeKey = `programTMs_${programId}`;
            const store = safeParse(storeKey, {});
            store.tms = store.tms || {};
            store.log = store.log || {};
            const global1RMs = safeParse('global1RMs', {});
            const factors = {};
            exercises.forEach(ex => {
                if (ex.percentageReference && ex.trainingMaxFactor) factors[normalizeExName(ex.percentageReference)] = ex.trainingMaxFactor;
            });
            const shift = (refName, delta) => {
                const factor = factors[refName] || 0.9;
                const current = getProgramTrainingMax(programId, refName, factor);
                if (!(current > 0)) return 0;
                store.tms[refName] = { tm: Math.round((current + delta) * 100) / 100, seed: Number(global1RMs[refName]) || 0 };
                return delta;
            };
            // Write as we go: getProgramTrainingMax reads the store back.
            const save = () => localStorage.setItem(storeKey, JSON.stringify(store));
            Object.entries(store.log[key] || {}).forEach(([refName, delta]) => { shift(refName, -delta); save(); });
            delete store.log[key];

            const applied = {};
            exercises.forEach((ex, exIndex) => {
                const rule = ex.tmProgression;
                if (!rule || ex.isDeleted || getPercentageTrainingMax(ex, programId) === null) return;
                const rowId = `ex-${exIndex}_b${rule.block - 1}_s1`;
                if (!savedSession[`${rowId}_check`]) return;
                const reps = parseFloat(savedSession[`${rowId}_reps`]) || 0;
                const step = rule.steps.filter(([minReps]) => reps >= minReps).pop();
                if (!step) return;
                const refName = normalizeExName(ex.percentageReference);
                if (shift(refName, step[1])) { applied[refName] = step[1]; save(); }
                Object.entries(rule.also || {}).forEach(([other, share]) => {
                    const otherName = normalizeExName(other);
                    const delta = Math.round(step[1] * share / 1.25) * 1.25;
                    if (delta && shift(otherName, delta)) { applied[otherName] = delta; save(); }
                });
            });
            if (Object.keys(applied).length) store.log[key] = applied;
            save();
            return applied;
        }

        // Renders the exercise title; if the name ends in a parenthetical naming a parent
        // lift that has a known ref 1RM (e.g. "Larsen Press (bench)"), the parenthetical is
        // a tappable link that opens the % -> ref-1RM slider modal. A program name without
        // the marker ("Spoto Press") still links when its canonical name carries one.
        function variationTitleHtml(ex, exIndex, isNonExercise, techniqueLift = null) {
            const title = name => techniqueLift
                ? `<button type="button" class="exercise-guide-title" onclick="openTechniqueGuide('${techniqueLift}', this)" aria-label="${escapeHtml(name)} technique guide">${escapeHtml(name)}</button>`
                : escapeHtml(name);
            if (!isNonExercise) {
                let pm = ex.name.match(/^(.*\S)\s*\(([^()]+)\)\s*$/);
                if (!pm && typeof normalizeExName === 'function') {
                    const cm = String(normalizeExName(ex.name)).match(/\(([^()]+)\)\s*$/);
                    if (cm) pm = [ex.name, ex.name, cm[1]];
                }
                if (pm && getResolved1RM(pm[2]) > 0) {
                    const safeFull = escapeJsAttr(ex.name);
                    const safeParent = escapeJsAttr(pm[2]);
                    const linkIcon = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
                    return `${title(pm[1])} <span class="variation-parent-link" onclick="event.stopPropagation(); openVariationPctModal(${exIndex}, '${safeFull}', '${safeParent}')">${linkIcon}${escapeHtml(pm[2])}</span>`;
                }
            }
            return title(ex.name);
        }

        function startProgram(programId) {
            if (!db[programId] || !db[programId].weeks) {
                showNotice('Program not ready', "This program has no data yet.");
                return;
            }
            const programWeeks = Object.keys(db[programId].weeks).sort((a,b) => a - b);

            if (programWeeks.length === 0) {
                showNotice('Program not ready', "This program has no data yet.");
                return;
            }

            currentProgram = programId;
            // Removed the localStorage overwrite here!
            
            if (!selectedWeek || !programWeeks.includes(selectedWeek)) {
                selectedWeek = programWeeks[0];
                selectedDay = null; 
            }
            
            updateLibraryUI();
            renderWeekPills();
            renderDayPills();
            
            switchTab('workout-screen');
            
            renderWorkout();
            updateBanners();
        }

        // Max top-set % programmed in a week — drives the periodization spine bar heights.
        function weekTopPct(weekData) {
            let m = 0;
            for (const d in weekData) {
                for (const ex of (weekData[d] || [])) {
                    for (const b of (ex.blocks || [])) {
                        if (b.pct && b.pct > m) m = b.pct;
                    }
                }
            }
            return m || 0.7;
        }

        function renderWeekPills() {
            const wContainer = document.getElementById('week-pills');
            if (!wContainer) return;
            // currentProgram is null after stopProgram(), and a program can vanish
            // from the DB between releases. Render empty rather than throwing.
            if (!currentProgram || !db[currentProgram] || !db[currentProgram].weeks) {
                wContainer.innerHTML = '';
                const meta0 = document.getElementById('spine-meta');
                if (meta0) meta0.innerHTML = '';
                return;
            }
            const programWeeks = Object.keys(db[currentProgram].weeks).sort((a,b) => a - b);

            const pcts = programWeeks.map(w => weekTopPct(db[currentProgram].weeks[w]));
            const maxP = Math.max(...pcts);
            const minP = Math.min(...pcts);

            wContainer.innerHTML = programWeeks.map((w, i) => {
                const daysInWeek = Object.keys(db[currentProgram].weeks[w] || {});
                let allCompleted = false;
                if (daysInWeek.length > 0) {
                    allCompleted = daysInWeek.every(d => completedDays[`${currentProgram}_w${w}_d${d}`] === true);
                }

                let classes = 'spine-col';
                if (w === selectedWeek) classes += ' active';
                if (allCompleted) classes += ' completed';

                // Bar height scales with that week's max top-set %; color fades teal → accent across the program (phase progression)
                const h = Math.round((pcts[i] - minP + 0.01) / (maxP - minP + 0.01) * 32 + 12);
                const t = programWeeks.length > 1 ? i / (programWeeks.length - 1) : 0;
                const color = `color-mix(in srgb, var(--accent) ${Math.round(t * 100)}%, var(--teal))`;

                return `<div class="${classes}" onclick="selectWeek('${w}')" title="Week ${w}: ${Math.round(pcts[i]*100)}%">
                    <div class="spine-bararea"><div class="spine-bar" style="height:${h}px; background: var(--teal-fill); background:${color};"></div></div>
                    <div class="spine-wk">${w}</div>
                </div>`;
            }).join('');

            // Header readout: selected week + its peak intensity
            const meta = document.getElementById('spine-meta');
            if (meta) {
                const idx = programWeeks.indexOf(selectedWeek);
                const pct = idx >= 0 ? Math.round(pcts[idx] * 100) : null;
                meta.innerHTML = pct !== null ? `Week ${selectedWeek} · <span class="spine-meta-pct">${pct}%</span>` : '';
            }
        }
        
        function selectWeek(w) {
            selectedWeek = w;
            selectedDay = null; 
            renderWeekPills();
            renderDayPills();
            renderWorkout();
        }
		
        function renderDayPills() {
            const dContainer0 = document.getElementById('day-pills');
            if (!dContainer0) return;
            if (!currentProgram || !db[currentProgram] || !db[currentProgram].weeks) {
                dContainer0.innerHTML = '';
                return;
            }
            const days = Object.keys(db[currentProgram]?.weeks?.[selectedWeek] || {}).sort((a,b) => a - b);
            if (!selectedDay || !days.includes(selectedDay)) {
                selectedDay = days.length > 0 ? days[0] : null;
            }
            
            const dContainer = document.getElementById('day-pills');
            dContainer.innerHTML = days.map(d => {
                const dKey = `${currentProgram}_w${selectedWeek}_d${d}`;
                const isCompleted = completedDays[dKey];
                const isAct = (activeWorkout && activeWorkout.key === dKey);

                let classes = 'dtab';
                if (d === selectedDay) classes += ' active';
                if (isCompleted) classes += ' completed';

                let icon = '';
                // Green border marks completion; orange dot marks a workout currently in progress
                if (isAct && !isCompleted) icon = `<span class="indicator-active">●</span>`;

                return `<div class="${classes}" onclick="selectDay('${d}')">Day ${d} ${icon}</div>`;
            }).join('');
        }

        function selectDay(d) {
            selectedDay = d;
            renderDayPills();
            renderWorkout();
        }

        function updateBanners() {
            const banner = document.getElementById('floating-banner');
            const activeScreen = document.querySelector('.app-screen.active');
            if (!banner || !activeScreen) return;
            const currentTabId = activeScreen.id;
            
            // ZOMBIE CHECK: Added db[activeWorkout.program] to ensure we only show banners for completely valid programs
            if (activeWorkout && db[activeWorkout.program] && currentTabId !== 'workout-screen' && currentTabId !== 'home-screen' && currentTabId !== 'summary-screen') {
                const pName = db[activeWorkout.program].name;
                
                banner.innerHTML = `
                    <div class="fb-plates" aria-hidden="true"><i></i><i></i><i></i></div>
                    <div class="fb-text">
                        <div class="fb-title">On the platform</div>
                        <div class="fb-subtitle">Week ${activeWorkout.week}, day ${activeWorkout.day} · ${escapeHtml(pName)}</div>
                    </div>
                    <div class="fb-action">Resume</div>
                `;
                banner.style.display = 'flex';
            } else {
                banner.style.display = 'none';
            }
            syncWakeLock();
        }

        function resumeWorkout() {
            if (!activeWorkout) return;
            
            // NEW: Zombie Killer - If the program memory is corrupted or missing, silently destroy it and abort!
            if (!db[activeWorkout.program]) {
                activeWorkout = null;
                localStorage.removeItem('activeWorkout');
                updateBanners();
                updateDashboard();
                return;
            }

            currentProgram = activeWorkout.program;
            if (!currentProgram.startsWith('Custom_')) {
                localStorage.setItem('activeProgram', currentProgram);
            }
            
            selectedWeek = activeWorkout.week;
            selectedDay = activeWorkout.day;
            
            updateLibraryUI();
            renderWeekPills();
            renderDayPills();
            
            switchTab('workout-screen');
            
            renderWorkout();
            updateBanners();

            // Auto-scroll to the next available unchecked set
            setTimeout(() => {
                const nextSet = document.querySelector('#workout-container .check-circle:not(.checked)');
                if (nextSet) {
                    const y = nextSet.getBoundingClientRect().top + window.scrollY - 150;
                    window.scrollTo({ top: y, behavior: 'smooth' });
                } else {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                }
            }, 150); 
        }

        function getWorkoutKey() {
            return `${currentProgram}_w${selectedWeek}_d${selectedDay}`;
        }

        function discardActiveWorkout() {
            if (!activeWorkout) return;
            flushSessionState();
            const snapshot = activeWorkout.backupState;
            if (snapshot) {
                ['actualBests', 'global1RMs', 'lastUsedWeights', 'prHistory'].forEach(store => {
                    if (snapshot[store] !== undefined) localStorage.setItem(store, JSON.stringify(snapshot[store]));
                });
            }
            // The selected preview may be a different day from the running session.
            localStorage.removeItem(activeWorkout.key);
            activeWorkout = null;
            localStorage.removeItem('activeWorkout');
            clearInterval(workoutDurationInterval);
            Object.values(window.exTimerState || {}).forEach(state => clearInterval(state.interval));
            window.exTimerState = {};
            closeTimer();
        }

        function getActiveExercises(prog, w, d, key) {
            let base = db[prog]?.weeks[w]?.[d] || [];
            let exercises = JSON.parse(JSON.stringify(base)); // Deep copy

            // Tag each exercise with its DB-original name before any swaps
            exercises.forEach(ex => { ex._originalName = ex.name; });

            let saved = safeParse(key, {});

            if (saved.addedExercises) {
                const added = JSON.parse(JSON.stringify(saved.addedExercises));
                added.forEach(ex => { ex._originalName = ex._originalName || ex.name; });
                exercises = exercises.concat(added);
            }

            // Added exercises can be swapped through the same control as prescribed ones.
            const programSwaps = safeParse(`programSwaps_${prog}`, {});
            exercises.forEach(ex => {
                if (programSwaps[ex._originalName]) ex.name = programSwaps[ex._originalName];
            });

            if (saved.deletedIndices) {
                saved.deletedIndices.forEach(idx => {
                    if (exercises[idx]) exercises[idx].isDeleted = true;
                });
            }

            // Legacy per-session swapped names (index-based, kept for backward compat)
            if (saved.swappedNames) {
                Object.keys(saved.swappedNames).forEach(idx => {
                    if (exercises[idx]) exercises[idx].name = saved.swappedNames[idx];
                });
            }

            // NEW: Apply Superset Links
            if (saved.supersets) {
                Object.keys(saved.supersets).forEach(idx => {
                    if (exercises[idx]) exercises[idx].supersetNext = saved.supersets[idx];
                });
            }

            // NEW: Apply modified notes
            if (saved.modifiedNotes) {
                Object.keys(saved.modifiedNotes).forEach(idx => {
                    if (exercises[idx]) exercises[idx].notes = saved.modifiedNotes[idx];
                });
            }

            // NEW: Apply fully modified block structures (e.g. Myo-rep conversions)
            if (saved.modifiedExBlocks) {
                Object.keys(saved.modifiedExBlocks).forEach(idx => {
                    if (exercises[idx]) exercises[idx].blocks = JSON.parse(JSON.stringify(saved.modifiedExBlocks[idx]));
                });
            }

            // Modes define the final block structure; set-count and deletion edits below
            // refer to that rendered structure, including blocks absent from the source DB.
            // A program can preset a mode on an exercise (`mode` in its JSON, same shape as a
            // stored one). The lifter's own choice wins, including { type: 'off' }.
            const programModes = safeParse(`programModes_${prog}`, {});
            exercises.forEach(ex => {
                const m = Object.prototype.hasOwnProperty.call(programModes, ex._originalName) ? programModes[ex._originalName] : ex.mode;
                if (m && (m.type === 'myo' || m.type === 'dropset')) {
                    ex.blocks = buildModeBlocks(ex, m);
                    ex._mode = m.type;
                }
            });

            // NEW: Apply modified set counts
            if (saved.modifiedBlocks) {
                Object.keys(saved.modifiedBlocks).forEach(bKey => {
                    const [eIdx, bIdx] = bKey.split('_');
                    if (exercises[eIdx] && exercises[eIdx].blocks[bIdx]) {
                        exercises[eIdx].blocks[bIdx].sets = saved.modifiedBlocks[bKey];
                    }
                });
            }

            // NEW: Apply per-block deletions (swiping the only set of a block removes the
            // block). Marked by index — not spliced — so saved set-data keys for the
            // exercise's other blocks stay aligned, mirroring deletedIndices for exercises.
            if (saved.deletedBlocks) {
                saved.deletedBlocks.forEach(bKey => {
                    const [eIdx, bIdx] = bKey.split('_');
                    if (exercises[eIdx] && exercises[eIdx].blocks[bIdx]) {
                        exercises[eIdx].blocks[bIdx]._deleted = true;
                    }
                });
            }

            return exercises;
        }

        // Build the block structure for a Myo-rep or Drop Set conversion. The activation
        // load/RPE is taken from the exercise's own prescribed block so each week keeps
        // its target. Drop blocks carry a cumulative `dropFactor` used to auto-strip weight.
        function buildModeBlocks(ex, mode) {
            const baseBlock = (ex.blocks || []).find(b => b.targetRpe || b.pct) || (ex.blocks || [])[0] || {};
            const baseRpe = mode.rpe || baseBlock.targetRpe || null;
            const basePct = baseBlock.pct || null;
            const actSets = Math.max(1, mode.actSets || 1);
            const actReps = mode.actReps || (mode.type === 'dropset' ? 6 : 12);

            if (mode.type === 'myo') {
                // Each activation set is its own block followed by its own back-offs:
                // two activations means activation → mini-sets → activation → mini-sets.
                const myo = [];
                for (let a = 1; a <= actSets; a++) {
                    myo.push({ type: 'work', sets: 1, reps: actReps, targetRpe: baseRpe || 8.0, pct: basePct });
                    myo.push({ type: 'backoff', sets: Math.max(1, mode.backSets || 4), reps: mode.backReps || Math.max(3, Math.floor(actReps / 2)), targetRpe: null, pct: null });
                }
                return myo;
            }
            // dropset — each activation set is its own block, followed by its own drop sequence,
            // so every activation+drops group is checked off independently.
            const drops = Math.max(1, mode.drops || 2);
            const strip = (mode.stripPct || 20) / 100;
            const blocks = [];
            for (let a = 1; a <= actSets; a++) {
                blocks.push({ type: 'work', sets: 1, reps: actReps, targetRpe: baseRpe || 9.0, pct: basePct });
                for (let i = 1; i <= drops; i++) {
                    blocks.push({
                        type: 'drop', sets: 1, reps: actReps, targetRpe: null, pct: null,
                        dropNum: i,                          // drop position within this activation group
                        dropPct: Math.round(strip * 100),    // per-step strip, for the label
                        dropFactor: Math.pow(1 - strip, i)   // cumulative factor off this group's activation load
                    });
                }
            }
            return blocks;
        }

        // The ONE way a session ends, for database programs and custom workouts alike
        // (custom workouts used to finish through a thinner copy that skipped the cloud
        // backup and the new-best snapshot). The log is built first and nothing is
        // committed until that has worked, so a failure leaves the session running.
        function finishWorkout(key, durationMs) {
            flushSessionState();
            let built, tmChanges;
            try {
                built = buildWorkoutLog(key, durationMs);
                tmChanges = applyTrainingMaxProgression(currentProgram, key,
                    getActiveExercises(currentProgram, selectedWeek, selectedDay, key), safeParse(key, {}));
            } catch (err) {
                console.error('Finish failed:', err);
                showErrorToast('Could not finish the workout. Nothing was lost, try again.');
                return false;
            }

            completedDays[key] = true;
            localStorage.setItem('completedDays', JSON.stringify(completedDays));
            // Bests as they stood at the start, so the summary can light up new ones.
            window._summaryBestsBefore = (activeWorkout && activeWorkout.backupState && activeWorkout.backupState.actualBests) || null;
            activeWorkout = null;
            localStorage.removeItem('activeWorkout');

            // If every day in the program is now complete, clear program-level swaps
            // so exercises revert to DB originals when the block is run again
            const allDone = Object.keys(db[currentProgram]?.weeks || {}).every(w =>
                Object.keys(db[currentProgram].weeks[w] || {}).every(d =>
                    completedDays[`${currentProgram}_w${w}_d${d}`]
                )
            );
            Object.values(window.exTimerState || {}).forEach(state => { if (state && state.interval) clearInterval(state.interval); });
            window.exTimerState = {};
            window.scrollTo({ top: 0, behavior: 'smooth' });
            closeTimer();
            clearInterval(workoutDurationInterval);
            const timerEl = document.getElementById('workout-duration');
            if (timerEl) timerEl.style.display = 'none';

            presentSummary(built);
            const tmEl = document.getElementById('sum-tm');
            if (tmEl) {
                const lines = Object.entries(tmChanges || {}).map(([ref, kg]) =>
                    `${escapeHtml(ref)} TM +${kgDisp(kg, 2)} ${unitSuffix()} → ${kgDisp(getProgramTrainingMax(currentProgram, ref, 0.9), 1)} ${unitSuffix()}`);
                tmEl.innerHTML = lines.join('<br>');
                tmEl.style.display = lines.length ? 'block' : 'none';
            }
            // The summary must read the same swapped names and converted blocks
            // that were shown while logging the final workout.
            if (allDone) {
                localStorage.removeItem(`programSwaps_${currentProgram}`);
                localStorage.removeItem(`programModes_${currentProgram}`);
            }
            gdriveBackup(); // silent cloud backup
            updateDashboard();
            return true;
        }

        async function toggleWorkoutState(action) {
            const key = getWorkoutKey();
            
            if (action === 'start') {
                if (activeWorkout && activeWorkout.key !== key) {
                    const confirmed = await showConfirm(
                        "Overwrite Active Session?",
                        "You already have a workout in progress. Do you want to discard it and start this one?",
                        "Start New",
                        "Cancel",
                        true
                    );
                    if (!confirmed) return;
                    discardActiveWorkout();
                }
                
                // NEW: Make this the official active program ONLY if it is a real database program
                if (!currentProgram.startsWith('Custom_')) {
                    localStorage.setItem('activeProgram', currentProgram);
                }
                
                // SNAPSHOT ENGINE: Backup global stats so they can be reverted if the workout is canceled
                const backupState = {
                    actualBests: safeParse('actualBests', {}),
                    global1RMs: safeParse('global1RMs', {}),
                    lastUsedWeights: safeParse('lastUsedWeights', {}),
                    prHistory: safeParse('prHistory', {}) // so canceled-workout PRs don't leave phantom timeline entries
                };
                
                activeWorkout = { key, program: currentProgram, week: selectedWeek, day: selectedDay, startTime: Date.now(), backupState: backupState };
                localStorage.setItem('activeWorkout', JSON.stringify(activeWorkout));
                delete completedDays[key];
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                insultedThisSession = {};
            
            } else if (action === 'finish') {
                const durationMs = activeWorkout && activeWorkout.startTime ? (Date.now() - activeWorkout.startTime) : 0;
                finishWorkout(key, durationMs);
                return;

            } else if (action === 'restart') {
                delete completedDays[key];
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                
                const backupState = {
                    actualBests: safeParse('actualBests', {}),
                    global1RMs: safeParse('global1RMs', {}),
                    lastUsedWeights: safeParse('lastUsedWeights', {}),
                    prHistory: safeParse('prHistory', {}) // so canceled-workout PRs don't leave phantom timeline entries
                };
                
                activeWorkout = { key, program: currentProgram, week: selectedWeek, day: selectedDay, startTime: Date.now(), backupState: backupState };
                localStorage.setItem('activeWorkout', JSON.stringify(activeWorkout));
            }
            
            renderDayPills();
            renderWorkout();
            updateBanners();
        }

        // Summary scoresheet: one line per lift with its top set, the change against the
        // last session that had the lift, and three lights when it set a new best.
        // Must run BEFORE the new log is pushed to workoutHistoryCache.
        function renderSummarySheet(details) {
            const el = document.getElementById('sum-lifts');
            if (!el) return;
            const topOf = (sets) => sets.reduce((t, s) => (!t || s.load > t.load || (s.load === t.load && s.reps > t.reps)) ? s : t, null);
            const before = window._summaryBestsBefore;
            const now = safeParse('actualBests', {});
            const rows = details.map(exLog => {
                const top = topOf(exLog.sets);
                if (!top) return '';
                const canon = normalizeExName(exLog.name);
                let prev = null;
                for (const log of workoutHistoryCache) {
                    const m = (log.details || []).find(d => normalizeExName(d.name) === canon && d.sets && d.sets.length);
                    if (m) { prev = topOf(m.sets); break; }
                }
                const isBest = !!(before && now[canon] && now[canon].e1rm > ((before[canon] && before[canon].e1rm) || 0));
                const topTxt = top.load > 0 ? `${kgDisp(top.load)} ${unitSuffix()}${top.reps > 0 ? ` × ${top.reps}` : ''}` : `${top.reps} reps`;
                let delta = 'First time', cls = '';
                if (prev) {
                    const d = top.load > 0 || prev.load > 0 ? top.load - prev.load : 0;
                    const r = top.reps - prev.reps;
                    if (d !== 0) { delta = `${d > 0 ? '+' : '−'}${kgDisp(Math.abs(d))} ${unitSuffix()}`; cls = d > 0 ? 'up' : 'down'; }
                    else if (r !== 0) { delta = `${r > 0 ? '+' : '−'}${Math.abs(r)} ${Math.abs(r) === 1 ? 'rep' : 'reps'}`; cls = r > 0 ? 'up' : 'down'; }
                    else delta = 'Same';
                }
                return `<div class="sum-lift${isBest ? ' is-best' : ''}">
                    <span class="sl-name">${escapeHtml(exLog.name)}${isBest ? '<span class="judge-lights" role="img" aria-label="New best"><i></i><i></i><i></i></span>' : ''}</span>
                    <span class="sl-top">${topTxt}</span>
                    <span class="sl-delta ${cls}">${delta}</span>
                </div>`;
            }).join('');
            el.innerHTML = rows ? `<div class="sum-lift sum-lift-head"><span>Lift</span><span>Top set</span><span>vs last</span></div>${rows}` : '';
            el.style.display = rows ? '' : 'none';
        }

        // Builds the history entry for a session from its saved inputs. It only reads,
        // so a failure here leaves the workout running with nothing half-written.
        function buildWorkoutLog(key, durationMs = 0) {
            const savedSession = safeParse(key, {});
            const exercises = getActiveExercises(currentProgram, selectedWeek, selectedDay, key);
            
            let totalVolume = 0;
            let completedSets = 0;
            let maxLoad = 0;
            let exCount = exercises.filter(ex => !ex.isDeleted).length;
            
            let workoutDetails = [];

            exercises.forEach((ex, exIndex) => {
                if (ex.isDeleted) return; // NEW: Ignore deleted exercises in the summary log
                const exId = `ex-${exIndex}`;
                let exerciseLog = { name: ex.name, sets: [] };

                ex.blocks.forEach((block, bIndex) => {
                    if (block._deleted) return; // block removed via swipe-delete of its only set
                    for(let s = 1; s <= block.sets; s++) {
                        const rowId = `${exId}_b${bIndex}_s${s}`;
                        const checkId = `${rowId}_check`;
                        const loadInputId = `${rowId}_load`;
                        const rpeInputId = `${rowId}_rpe`;
                        const repsInputId = `${rowId}_reps`; 
                        
                        if (savedSession[checkId]) { 
                            completedSets++;
                            const load = parseFloat(savedSession[loadInputId]) || 0;
                            const rpe = savedSession[rpeInputId] || '';
                            const enteredReps = parseFloat(savedSession[repsInputId]);
                            const actualReps = Number.isFinite(enteredReps) ? enteredReps :
                                (isAmrapSet(block, s) ? 0 : (parseFloat(block.reps) || 0));
                            
                            let effectiveLoad = load;
                            if (isBodyweightExercise(ex.name)) {
                                const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                                if (bw > 0) effectiveLoad += bw;
                            }
                            effectiveLoad = Math.max(0, effectiveLoad); // assisted, bodyweight unknown
                            
                            totalVolume += (effectiveLoad * actualReps);
                            if (effectiveLoad > maxLoad) maxLoad = effectiveLoad;

                            const setEntry = { reps: actualReps, load: load, rpe: rpe };
                            const setNote = savedSession[`${rowId}_note`];
                            if (setNote) setEntry.note = setNote;
                            if (savedSession[`${rowId}_video`]) setEntry.videoAnalysis = savedSession[`${rowId}_video`];
                            exerciseLog.sets.push(setEntry);
                        }
                        
                        // Process extras tied directly to Set 's'
                        const extrasKey = `extras_${exIndex}_${bIndex}_s${s}`;
                        const extrasArray = savedSession[extrasKey] || [];
                        
                        extrasArray.forEach((extraData, eIdx) => {
                            const extraRowId = `${rowId}_extra_${eIdx}`;
                            const extraCheckId = `${extraRowId}_check`;
                            
                            if (savedSession[extraCheckId]) { 
                                completedSets++;
                                const load = parseFloat(savedSession[`${extraRowId}_load`]) || 0;
                                const rpe = savedSession[`${extraRowId}_rpe`] || '';
                                
                                let actualReps = parseFloat(savedSession[`${extraRowId}_reps`]);
                                if (isNaN(actualReps)) actualReps = parseFloat(extraData.reps) || 0;
                                
                                let effectiveLoad = load;
                                if (isBodyweightExercise(ex.name)) {
                                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                                    if (bw > 0) effectiveLoad += bw;
                                }
                                effectiveLoad = Math.max(0, effectiveLoad);
                                totalVolume += (effectiveLoad * actualReps);
                                if (effectiveLoad > maxLoad) maxLoad = effectiveLoad;
                                
                                const extraEntry = { reps: actualReps, load: load, rpe: rpe, isTargetSet: true };
                                if (savedSession[`${extraRowId}_video`]) extraEntry.videoAnalysis = savedSession[`${extraRowId}_video`];
                                exerciseLog.sets.push(extraEntry);
                            }
                        });
                    }
                });
                
                if (exerciseLog.sets.length > 0) workoutDetails.push(exerciseLog);
            });

            return {
                exCount, maxLoad,
                logEntry: {
                    id: Date.now().toString(),
                    key: key,
                    programName: db[currentProgram]?.name || currentProgram,
                    week: selectedWeek,
                    day: selectedDay,
                    date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
                    volume: totalVolume,
                    sets: completedSets,
                    duration: durationMs,
                    details: workoutDetails
                }
            };
        }

        // Shows the summary screen for a built log and stores the log in history.
        function presentSummary(built) {
            const { logEntry, exCount, maxLoad } = built;
            let timeString = "00:00";
            if (logEntry.duration > 0) {
                const totalSecs = Math.floor(logEntry.duration / 1000);
                const h = Math.floor(totalSecs / 3600);
                const m = Math.floor((totalSecs % 3600) / 60).toString().padStart(2, '0');
                const s = (totalSecs % 60).toString().padStart(2, '0');
                timeString = h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
            }

            const timeEl = document.getElementById('sum-time');
            const volEl = document.getElementById('sum-vol');
            const setsEl = document.getElementById('sum-sets');
            const maxEl = document.getElementById('sum-max');
            const exEl = document.getElementById('sum-ex');

            if (timeEl) timeEl.innerText = timeString;
            if (volEl) volEl.innerText = `${kgDisp(logEntry.volume, 0).toLocaleString('en-US')} ${unitSuffix()}`;
            if (setsEl) setsEl.innerText = logEntry.sets;
            if (maxEl) maxEl.innerText = `${kgDisp(maxLoad, 1)} ${unitSuffix()}`;
            if (exEl) exEl.innerText = exCount;

            // Must run before the new log joins the history it is compared against.
            renderSummarySheet(logEntry.details);

            workoutHistoryCache.unshift(logEntry);
            saveHistory();
            window._lastSummaryLogId = logEntry.id;

            renderDayPills();
            switchTab('summary-screen');
            const noteEl = document.getElementById('session-note');
            if (noteEl) noteEl.value = '';
            if (typeof fireConfetti === 'function') fireConfetti();
        }

        function generateSummary(key, durationMs = 0) {
            presentSummary(buildWorkoutLog(key, durationMs));
        }

        window.saveSessionNote = function(val) {
            const entry = workoutHistoryCache.find(h => h.id === window._lastSummaryLogId);
            if (!entry) return;
            if (val.trim()) entry.note = val.trim();
            else delete entry.note;
            // Start persistence while the input event is active, before navigation or
            // closing the PWA can discard a debounce timer. Exports see the edit now too.
            return saveHistory();
        };

    let currentChartEx = '';

        window.selectChartEx = function(ex) {
            currentChartEx = ex;
            document.getElementById('chart-exercise-btn').innerText = ex;
            document.getElementById('chart-exercise-modal').style.display = 'none';
            drawChart();
        };

        window.setChartRange = function(r) {
            window.chartRange = r;
            document.querySelectorAll('.chart-range-pill').forEach(b =>
                b.classList.toggle('active', b.dataset.range === String(r)));
            drawChart();
        };

        function initChartSelect() {
            let history = safeParse('workoutHistory', []);
            let exSet = new Set();
            history.forEach(log => (log.details || []).forEach(e => exSet.add(normalizeExName(e.name))));
            let listHtml = document.getElementById('chart-exercise-list');
            let selectDisplay = document.getElementById('chart-exercise-btn');
            if(!listHtml || !selectDisplay) return;
            
            let options = Array.from(exSet).sort();
            
            if(options.length === 0) {
                selectDisplay.innerText = 'No Data';
                listHtml.innerHTML = '<div style="padding: 15px; color: var(--text-muted); text-align: center;">No exercises logged yet.</div>';
                currentChartEx = '';
                drawChart();
                return;
            }
            
            if(!options.includes(currentChartEx)) {
                currentChartEx = options.includes('Squat') ? 'Squat' : options[0];
            }
            
            selectDisplay.innerText = currentChartEx;
            
            // Map the options into the new scrollable modal list
            listHtml.innerHTML = options.map(o => 
                `<div class="custom-option" style="padding: 15px 14px; border-bottom: 1px solid rgba(var(--tint-rgb),0.05);" onclick="selectChartEx('${escapeJsAttr(o)}')">${escapeHtml(o)}</div>`
            ).join('');
            
            drawChart();
        }

        window.drawChart = function() {
            const container = document.getElementById('chart-container');
            if(!container) return;
            const headline = document.getElementById('chart-headline');
            if (headline) headline.innerHTML = '';
            if(!currentChartEx) {
                container.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:30px 0;color:var(--text-muted);">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                    <span style="font-size:13px;font-style:italic;">Complete a workout to plot progress.</span>
                </div>`;
                return;
            }
            
            let exName = currentChartEx;
            let history = safeParse('workoutHistory', []).slice().reverse(); 
            
            // --- NEW: e1RM CALCULATION ENGINE FOR PLOTTING ---
            const getE1RM = (weight, reps, rpe) => rtsE1RM(weight, reps, rpe);

            // Group by calendar day — keep only the highest e1RM per day
            let dayMap = {};
            history.forEach(log => {
                // Canonical-name match: merges data logged under aliases (and multiple
                // same-lift entries within one session, e.g. a "(Backoffs)" slot)
                const matches = (log.details || []).filter(e => normalizeExName(e.name) === exName);
                // Keep the set that produced the day's best e1RM: the tap bubble shows it.
                let best = null;
                matches.forEach(m => (m.sets || []).forEach(s => {
                    const e = getE1RM(s.load, s.reps, s.rpe);
                    if (e > 0 && (!best || e > best.e)) best = { e, set: s, name: m.name };
                }));
                if (best) {
                    const ts = parseInt(log.id);
                    const dateKey = localDateKey(new Date(ts));
                    if(!dayMap[dateKey] || best.e > dayMap[dateKey].value) {
                        dayMap[dateKey] = { value: parseFloat(best.e.toFixed(1)), ts, set: best.set, name: best.name };
                    }
                }
            });
            // Range selector: 'recent' = last 7 sessions (original behavior),
            // a number = trailing days, 'all' = everything logged.
            const chartRange = window.chartRange || 'recent';
            let data = Object.values(dayMap).sort((a, b) => a.ts - b.ts);
            if (chartRange === 'recent') {
                data = data.slice(-7);
            } else if (chartRange !== 'all') {
                const cutoff = Date.now() - parseInt(chartRange) * 86400000;
                data = data.filter(d => d.ts >= cutoff);
            }

            if(data.length < 2) {
                container.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:30px 0;color:var(--text-muted);">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
                    <span style="font-size:13px;font-style:italic;">Need 2 sessions of this lift to plot progress.</span>
                </div>`;
                return;
            }
            
            if (headline) {
                const last = data[data.length - 1].value, first = data[0].value;
                const delta = Math.round((last - first) * 10) / 10;
                headline.innerHTML = `<span class="chart-headline-val">${kgDisp(last)}<small> ${unitSuffix()}</small></span>`
                    + `<span class="chart-headline-sub">Estimated 1RM${delta !== 0 ? `, ${delta > 0 ? '+' : '−'}${kgDisp(Math.abs(delta))} ${unitSuffix()} over this range` : ''}</span>`;
            }

            // Plot in the lifter's unit so the y-axis ticks land on round numbers.
            const toUnit = kg => isLbs() ? kg * LB_PER_KG : kg;
            const w = container.clientWidth;
            const h = 170;
            const left = 34, right = 10, top = 16, bottom = h - 24;
            const plotW = Math.max(40, w - left - right);
            const vals = data.map(d => toUnit(d.value));
            let lo = Math.min(...vals), hi = Math.max(...vals);
            // Nice tick step for about three to four intervals.
            const span = Math.max(hi - lo, toUnit(4));
            const raw = span / 3, mag = Math.pow(10, Math.floor(Math.log10(raw)));
            const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
            lo = Math.floor(lo / step) * step;
            hi = Math.ceil(hi / step) * step;
            if (hi - lo < step * 2) hi = lo + step * 2;
            const yOf = v => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
            const xOf = i => left + 8 + (data.length === 1 ? 0 : i / (data.length - 1)) * (plotW - 16);
            const tickDec = step % 1 ? 1 : 0;
            const FONT = 'font-family="Sofia Sans Extra Condensed, Sofia Sans, sans-serif"';

            let gridHtml = '';
            for (let v = lo; v <= hi + step / 2; v += step) {
                const y = yOf(v);
                gridHtml += `<line x1="${left}" y1="${y}" x2="${w - right}" y2="${y}" stroke="var(--border)" stroke-width="1" stroke-dasharray="4 4"/>`
                    + `<text x="${left - 6}" y="${y + 3.5}" fill="var(--text-muted)" font-size="11" font-weight="700" text-anchor="end" ${FONT}>${v.toFixed(tickDec)}</text>`;
            }

            // Long ranges cross years: label months with the year instead of days.
            const spanDays = (data[data.length - 1].ts - data[0].ts) / 86400000;
            const fmtDate = ts => {
                const d = new Date(ts);
                if (spanDays > 200) return `${d.toLocaleDateString('en-US', { month: 'short' })} '${String(d.getFullYear()).slice(2)}`;
                return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            };
            const many = data.length > 9;
            const maxIdx = vals.reduce((mi, v, i) => v > vals[mi] ? i : mi, 0);
            const pts = data.map((d, i) => ({ x: xOf(i), y: yOf(vals[i]) }));
            // Date labels: the last point always, then left to right wherever there is room.
            const GAP = 46, n = data.length;
            const labelled = new Set([n - 1]);
            let prevX = -Infinity, prevText = '';
            for (let i = 0; i < n - 1; i++) {
                const t = fmtDate(data[i].ts);
                if (pts[i].x - prevX >= GAP && pts[n - 1].x - pts[i].x >= GAP && t !== prevText) {
                    labelled.add(i); prevX = pts[i].x; prevText = t;
                }
            }
            const circles = pts.map((p, i) => {
                let svg = `<circle cx="${p.x}" cy="${p.y}" r="${many ? 3.5 : 5}" fill="var(--bg)" stroke="var(--accent)" stroke-width="2"/>`;
                // The y-axis carries the scale; the peak keeps its number so the best reads at a glance.
                if (i === maxIdx) svg += `<text x="${p.x}" y="${p.y - 10}" fill="var(--text-main)" font-size="12" font-weight="800" text-anchor="middle" ${FONT}>${kgDisp(data[i].value)}</text>`;
                if (labelled.has(i) && !(i === n - 1 && n > 1 && fmtDate(data[i].ts) === prevText))
                    svg += `<text x="${p.x}" y="${h - 6}" fill="var(--text-muted)" font-size="11" text-anchor="middle" ${FONT}>${fmtDate(data[i].ts)}</text>`;
                return svg;
            }).join('');

            const line = pts.map(p => `${p.x},${p.y}`).join(' ');
            const fillPoly = `${line} ${pts[pts.length - 1].x},${bottom} ${pts[0].x},${bottom}`;

            container.innerHTML = `<svg class="chart-svg" width="100%" height="${h}" style="overflow:visible;">
                                      <defs>
                                        <linearGradient id="chartFill" x1="0" y1="0" x2="0" y2="1">
                                          <stop offset="0%"   stop-color="var(--accent)" stop-opacity="0.25"/>
                                          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0"/>
                                        </linearGradient>
                                      </defs>
                                      ${gridHtml}
                                      <line class="chart-guide" x1="0" y1="${top}" x2="0" y2="${bottom}" stroke="var(--line-strong, var(--border))" stroke-width="1" visibility="hidden"/>
                                      <polygon points="${fillPoly}" fill="url(#chartFill)" class="chart-fill"/>
                                      <polyline points="${line}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="chart-line"/>
                                      ${circles}
                                      <circle class="chart-sel" r="7" fill="var(--accent-fill)" stroke="var(--bg)" stroke-width="3" visibility="hidden"/>
                                   </svg><div class="chart-tip" role="status" aria-live="polite" hidden></div>`;
            bindChartTips(container, data, pts);
        };

        // Tap (or drag across) the e1RM chart: a bubble names the set behind the point.
        let chartTipIdx = -1;
        function bindChartTips(container, data, pts) {
            chartTipIdx = -1;
            const svg = container.querySelector('.chart-svg');
            const tip = container.querySelector('.chart-tip');
            const sel = svg.querySelector('.chart-sel');
            const guide = svg.querySelector('.chart-guide');
            const hide = () => {
                chartTipIdx = -1;
                tip.hidden = true;
                sel.setAttribute('visibility', 'hidden');
                guide.setAttribute('visibility', 'hidden');
            };
            const show = i => {
                chartTipIdx = i;
                const d = data[i], p = pts[i], s = d.set || {};
                const reps = Number(s.reps) || 0;
                const load = Number(s.load) || 0;
                const rpe = s.rpe !== '' && s.rpe != null && isFinite(parseFloat(s.rpe)) ? parseFloat(s.rpe) : null;
                const named = d.name && d.name !== currentChartEx ? `<span class="ct-name">${escapeHtml(d.name)}</span>` : '';
                tip.innerHTML = `<span class="ct-date">${escapeHtml(fmtShortDate(d.ts))}</span>${named}`
                    + `<span class="ct-set">${kgDisp(load)}<small> ${unitSuffix()}</small> × ${reps}${rpe !== null ? `<small> @ ${rpe}</small>` : ''}</span>`
                    + `<span class="ct-e1rm">e1RM ${kgDisp(d.value)} ${unitSuffix()}</span>`;
                tip.hidden = false;
                sel.setAttribute('cx', p.x); sel.setAttribute('cy', p.y);
                sel.setAttribute('visibility', 'visible');
                guide.setAttribute('x1', p.x); guide.setAttribute('x2', p.x);
                guide.setAttribute('visibility', 'visible');
                // Above the point, flipped below when it would leave the chart's top; kept inside the card.
                const cw = container.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
                const x = Math.min(Math.max(p.x - tw / 2, 0), cw - tw);
                const below = p.y - th - 14 < -8;
                tip.style.left = x + 'px';
                tip.style.top = (below ? p.y + 14 : p.y - th - 14) + 'px';
                tip.classList.toggle('below', below);
                tip.style.setProperty('--caret-x', Math.min(Math.max(p.x - x, 12), tw - 12) + 'px');
            };
            const nearest = e => {
                const r = svg.getBoundingClientRect();
                const x = e.clientX - r.left;
                let best = 0;
                pts.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(pts[best].x - x)) best = i; });
                return best;
            };
            let dragging = false, startIdx = -1, moved = false;
            svg.addEventListener('pointerdown', e => {
                dragging = true; moved = false;
                startIdx = chartTipIdx;
                const i = nearest(e);
                if (i !== chartTipIdx) show(i);
            });
            svg.addEventListener('pointermove', e => {
                if (!dragging) return;
                const i = nearest(e);
                if (i !== chartTipIdx) { moved = true; show(i); }
            });
            const end = e => {
                if (!dragging) return;
                dragging = false;
                // A second tap on the point that is already open closes it.
                if (e.type === 'pointerup' && !moved && startIdx !== -1 && startIdx === chartTipIdx) hide();
            };
            svg.addEventListener('pointerup', end);
            svg.addEventListener('pointercancel', end);
            container._hideTip = hide;
        }
        document.addEventListener('pointerdown', e => {
            const c = document.getElementById('chart-container');
            if (c && c._hideTip && chartTipIdx !== -1 && !c.contains(e.target)) c._hideTip();
        }, true);

    // Muscle involvement rules: pattern → { muscle: percentage }
    const MUSCLE_RULES = [
        { p: /squat|box squat|zercher|tempo squat|pause.*squat|safety bar|no belt.*squat|highbar|2.count pause.*squat|3.0.0 tempo.*squat|3.2.0.*squat|4.0.0.*squat|6.0.0.*squat/i, m: { quads: .45, glutes: .30, hamstrings: .15, core: .10 } },
        { p: /leg press|single leg press/i, m: { quads: .55, glutes: .30, hamstrings: .15 } },
        { p: /leg extension/i, m: { quads: .95, core: .05 } },
        { p: /lunge|bulgarian|split squat|reverse lunge/i, m: { quads: .40, glutes: .35, hamstrings: .20, core: .05 } },
        { p: /front squat/i, m: { quads: .55, glutes: .20, core: .15, hamstrings: .10 } },
        { p: /standard height|conventional.*dead|vs bands.*dead|pause.*dead|2ct pause.*dead|non comp.*dead|deficit dead|5.3.0.*dead/i, m: { back: .25, glutes: .25, hamstrings: .25, quads: .15, forearms: .10 } },
        { p: /romanian|rdl|stiff.?leg|single leg rdl|3.0.0 tempo.*dead|4.0.0.*stiff|6.0.0.*stiff|snatch.grip.*dead/i, m: { hamstrings: .40, glutes: .30, back: .20, forearms: .10 } },
        { p: /good morning/i, m: { hamstrings: .40, glutes: .30, lowerBack: .25, core: .05 } },
        { p: /leg curl|single.leg.*curl/i, m: { hamstrings: .85, calves: .15 } },
        { p: /back extension|low back/i, m: { lowerBack: .50, glutes: .30, hamstrings: .20 } },
        { p: /hip thrust|glute/i, m: { glutes: .65, hamstrings: .25, core: .10 } },
        { p: /bench|spoto|larsen|slingshot|board|touch and go|feet.?up|pin bench|overload.*bench|wide grip.*bench|pause.*bench|tempo bench|2ct pause bench|3.count.*bench|5ct pause.*bench|6.0.0 bench|4.0.0 tempo.*bench|3.0.0 tempo.*bench|machine chest press/i, m: { chest: .55, triceps: .25, frontDelts: .20 } },
        { p: /close grip bench|2ct pause close grip/i, m: { triceps: .45, chest: .35, frontDelts: .20 } },
        { p: /chest.?fly|cable.?chest/i, m: { chest: .85, frontDelts: .15 } },
        { p: /dip/i, m: { chest: .40, triceps: .40, frontDelts: .20 } },
        { p: /overhead press|ohp|shoulder press|seated.*press|strict press|military|clean and press|press away|seated bb ohp|seated pin press|seated strict/i, m: { frontDelts: .40, triceps: .30, chest: .15, core: .15 } },
        { p: /barbell row|pendlay|meadows|power row|seated.*row|chest supported|strict.*row|wide grip.*row|1.arm.*row/i, m: { back: .55, biceps: .25, rearDelts: .20 } },
        { p: /pull.?up|chin.?up|lat.?pull|rack chin|neutral grip|wide grip pull/i, m: { back: .50, biceps: .30, rearDelts: .10, forearms: .10 } },
        { p: /bicep|curl|preacher/i, m: { biceps: .85, forearms: .15 } },
        { p: /tricep|skull|pushdown|kickback|overhead.*extension/i, m: { triceps: .90, frontDelts: .10 } },
        { p: /rear delt/i, m: { rearDelts: .80, back: .20 } },
        { p: /face pull|pull apart|band pull/i, m: { rearDelts: .50, back: .30, biceps: .20 } },
        { p: /shrug/i, m: { traps: .85, forearms: .15 } },
        { p: /calf/i, m: { calves: 1.0 } },
        { p: /plank|crunch|ab|core|rolling plank|cable crunch/i, m: { core: 1.0 } },
        { p: /farmer|carry/i, m: { forearms: .30, traps: .25, core: .25, glutes: .20 } },
        { p: /snatch|one arm.*snatch/i, m: { back: .25, traps: .25, frontDelts: .20, glutes: .15, hamstrings: .15 } },
    ];

    function getMuscleSplit(name) {
        const n = (name || '').toLowerCase();
        for (const rule of MUSCLE_RULES) {
            if (rule.p.test(n)) return rule.m;
        }
        return null;
    }

    // Helper: local YYYY-MM-DD (avoids UTC shift from toISOString)
    function localDateKey(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    function renderHeatmap() {
        const card = document.getElementById('volume-heatmap-card');
        if (!card) return;

        const history = safeParse('workoutHistory', []);
        const WEEKS = 16;
        const DAYS = 7;
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Align start to the most recent Monday
        const dayOfWeek = (today.getDay() + 6) % 7;
        const gridStart = new Date(today);
        gridStart.setDate(today.getDate() - dayOfWeek - (WEEKS - 1) * 7);

        // Build volume map and muscle breakdown map using LOCAL dates
        const volMap = {};
        const muscleMap = {};
        history.forEach(log => {
            const ts = parseInt(log.id);
            if (isNaN(ts)) return;
            const d = new Date(ts);
            d.setHours(0, 0, 0, 0);
            const key = localDateKey(d);
            volMap[key] = (volMap[key] || 0) + (log.volume || 0);
            if (!muscleMap[key]) muscleMap[key] = {};
            if (log.details && Array.isArray(log.details)) {
                log.details.forEach(ex => {
                    const split = getMuscleSplit(ex.name || '');
                    if (!split) return;
                    const exVol = (ex.sets || []).reduce((sum, s) => sum + ((s.load || 0) * (s.reps || 0)), 0);
                    Object.entries(split).forEach(([muscle, pct]) => {
                        muscleMap[key][muscle] = (muscleMap[key][muscle] || 0) + exVol * pct;
                    });
                });
            }
        });
        window.heatmapMuscleData = muscleMap;

        const maxVol = Math.max(...Object.values(volMap), 1);

        // Build cells using local dates
        const cells = [];
        for (let w = 0; w < WEEKS; w++) {
            const col = [];
            for (let d = 0; d < DAYS; d++) {
                const date = new Date(gridStart);
                date.setDate(gridStart.getDate() + w * 7 + d);
                const key = localDateKey(date);
                col.push({ key, vol: volMap[key] || 0, date });
            }
            cells.push(col);
        }

        // Month labels
        const monthLabels = cells.map((col, wi) => {
            const firstDay = col[0].date;
            const prevFirst = wi > 0 ? cells[wi - 1][0].date : null;
            if (!prevFirst || firstDay.getMonth() !== prevFirst.getMonth()) {
                return firstDay.toLocaleString('en-US', { month: 'short' });
            }
            return '';
        });

        const dayLabels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

        const cellColor = (vol) => {
            if (vol <= 0) return 'var(--surface-row)';
            const t = vol / maxVol;
            if (t < 0.25) return 'rgba(var(--teal-rgb), 0.30)';
            if (t < 0.6)  return 'rgba(var(--teal-rgb), 0.60)';
            return 'var(--teal)';
        };

        // Colorbar labels
        const fmtVol = (vKg) => {
            const v = getUnit() === 'lbs' ? vKg * 2.2046 : vKg;
            return (v >= 1000 ? (v / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : Math.round(v)) + ' ' + unitSuffix();
        };

        let html = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <span class="heatmap-title">Training days</span>
            <span style="font-size:11px; color:var(--text-muted);">last ${WEEKS} weeks</span>
        </div>
        <div style="display:flex; gap:3px;">
            <div style="display:flex; flex-direction:column; gap:2px; margin-top:16px; margin-right:1px;">
                ${dayLabels.map((l, i) => i % 2 === 0
                    ? `<div style="width:10px; height:10px; font-size:7px; color:var(--text-muted); display:flex; align-items:center; justify-content:center;">${l}</div>`
                    : `<div style="width:10px; height:10px;"></div>`
                ).join('')}
            </div>
            <div style="display:flex; gap:2px; flex:1; overflow-x:auto; padding-bottom:2px;">
                ${cells.map((col, wi) => `
                <div style="display:flex; flex-direction:column; gap:2px; flex-shrink:0;">
                    <div style="height:14px; font-size:7px; color:var(--text-muted); white-space:nowrap; overflow:hidden;">${monthLabels[wi]}</div>
                    ${col.map(cell => `<div style="width:10px; height:10px; border-radius:4px; background:${cellColor(cell.vol)}; cursor:${cell.vol > 0 ? 'pointer' : 'default'};" onclick="showHeatmapTooltip(event,'${cell.key}')"></div>`).join('')}
                </div>`).join('')}
            </div>
            <div style="display:flex; flex-direction:column; align-items:center; margin-top:16px; margin-left:4px; gap:0;">
                <span style="font-size:7px; color:var(--text-muted); margin-bottom:2px;">${fmtVol(maxVol)}</span>
                <div style="width:8px; flex:1; border-radius:4px; background:linear-gradient(to bottom, var(--teal), rgba(var(--teal-rgb), 0.60), rgba(var(--teal-rgb), 0.30), var(--input-bg)); min-height:60px;"></div>
                <span style="font-size:7px; color:var(--text-muted); margin-top:2px;">0</span>
            </div>
        </div>`;

        card.innerHTML = html;
    }

    // SVG anatomy: muscle color based on volume
    function mc(vol, maxV) {
        if (!vol || vol <= 0) return '#2a2a30';
        const t = Math.min(vol / maxV, 1);
        return 'rgba(var(--teal-rgb),' + (0.25 + 0.75 * t).toFixed(2) + ')';
    }

    // Anatomically accurate muscle polygons (react-body-highlighter, coordinate space 0-100 x, 0-220 y)
    const ANT = {
        head:       ['42.4489796 2.85714286 40 11.8367347 42.0408163 19.5918367 46.122449 23.2653061 49.7959184 25.3061224 54.6938776 22.4489796 57.5510204 19.1836735 59.1836735 10.2040816 57.1428571 2.44897959 49.7959184 0'],
        neck:       ['55.5102041 23.6734694 50.6122449 33.4693878 50.6122449 39.1836735 61.6326531 40 70.6122449 44.8979592 69.3877551 36.7346939 63.2653061 35.1020408 58.3673469 30.6122449','28.9795918 44.8979592 30.2040816 37.1428571 36.3265306 35.1020408 41.2244898 30.2040816 44.4897959 24.4897959 48.9795918 33.877551 48.5714286 39.1836735 37.9591837 39.5918367'],
        chest:      ['51.8367347 41.6326531 51.0204082 55.1020408 57.9591837 57.9591837 67.755102 55.5102041 70.6122449 47.3469388 62.0408163 41.6326531','29.7959184 46.5306122 31.4285714 55.5102041 40.8163265 57.9591837 48.1632653 55.1020408 47.755102 42.0408163 37.5510204 42.0408163'],
        obliques:   ['68.5714286 63.2653061 67.3469388 57.1428571 58.7755102 59.5918367 60 64.0816327 60.4081633 83.2653061 65.7142857 78.7755102 66.5306122 69.7959184','33.877551 78.3673469 33.0612245 71.8367347 31.0204082 63.2653061 32.244898 57.1428571 40.8163265 59.1836735 39.1836735 63.2653061 39.1836735 83.6734694'],
        abs:        ['56.3265306 59.1836735 57.9591837 64.0816327 58.3673469 77.9591837 58.3673469 92.6530612 56.3265306 98.3673469 55.1020408 104.081633 51.4285714 107.755102 51.0204082 84.4897959 50.6122449 67.3469388 51.0204082 57.1428571','43.6734694 58.7755102 48.5714286 57.1428571 48.9795918 67.3469388 48.5714286 84.4897959 48.1632653 107.346939 44.4897959 103.673469 40.8163265 91.4285714 40.8163265 78.3673469 41.2244898 64.4897959'],
        biceps:     ['16.7346939 68.1632653 17.9591837 71.4285714 22.8571429 66.122449 28.9795918 53.877551 27.755102 49.3877551 20.4081633 55.9183673','71.4285714 49.3877551 70.2040816 54.6938776 76.3265306 66.122449 81.6326531 71.8367347 82.8571429 68.9795918 78.7755102 55.5102041'],
        triceps:    ['69.3877551 55.5102041 69.3877551 61.6326531 75.9183673 72.6530612 77.5510204 70.2040816 75.5102041 67.3469388','22.4489796 69.3877551 29.7959184 55.5102041 29.7959184 60.8163265 22.8571429 73.0612245'],
        frontDelts: ['78.3673469 53.0612245 79.5918367 47.755102 79.1836735 41.2244898 75.9183673 37.9591837 71.0204082 36.3265306 72.244898 42.8571429 71.4285714 47.3469388','28.1632653 47.3469388 21.2244898 53.0612245 20 47.755102 20.4081633 40.8163265 24.4897959 37.1428571 28.5714286 37.1428571 26.9387755 43.2653061'],
        abductors:  ['52.6530612 110.204082 54.2857143 124.897959 60 110.204082 62.0408163 100 64.8979592 94.2857143 60 92.6530612 56.7346939 104.489796','47.755102 110.612245 44.8979592 125.306122 42.0408163 115.918367 40.4081633 113.061224 39.5918367 107.346939 37.9591837 102.44898 34.6938776 93.877551 39.5918367 92.244898 41.6326531 99.1836735 43.6734694 105.306122'],
        quads:      ['34.6938776 98.7755102 37.1428571 108.163265 37.1428571 127.755102 34.2857143 137.142857 31.0204082 132.653061 29.3877551 120 28.1632653 111.428571 29.3877551 100.816327 32.244898 94.6938776','63.2653061 105.714286 64.4897959 100 66.9387755 94.6938776 70.2040816 101.22449 71.0204082 111.836735 68.1632653 133.061224 65.3061224 137.55102 62.4489796 128.571429 62.0408163 111.428571','38.7755102 129.387755 38.3673469 112.244898 41.2244898 118.367347 44.4897959 129.387755 42.8571429 135.102041 40 146.122449 36.3265306 146.530612 35.5102041 140','59.5918367 145.714286 55.5102041 128.979592 60.8163265 113.877551 61.2244898 130.204082 64.0816327 139.591837 62.8571429 146.530612','32.6530612 138.367347 26.5306122 145.714286 25.7142857 136.734694 25.7142857 127.346939 26.9387755 114.285714 29.3877551 133.469388','71.8367347 113.061224 73.877551 124.081633 73.877551 140.408163 72.6530612 145.714286 66.5306122 138.367347 70.2040816 133.469388'],
        knees:      ['33.877551 140 34.6938776 143.265306 35.5102041 147.346939 36.3265306 151.020408 35.1020408 156.734694 29.7959184 156.734694 27.3469388 152.653061 27.3469388 147.346939 30.2040816 144.081633','65.7142857 140 72.244898 147.755102 72.244898 152.244898 69.7959184 157.142857 64.8979592 156.734694 62.8571429 151.020408'],
        calves:     ['71.4285714 160.408163 73.4693878 153.469388 76.7346939 161.22449 79.5918367 167.755102 78.3673469 187.755102 79.5918367 195.510204 74.6938776 195.510204','24.8979592 194.693878 27.755102 164.897959 28.1632653 160.408163 26.122449 154.285714 24.8979592 157.55102 22.4489796 161.632653 20.8163265 167.755102 22.0408163 188.163265 20.8163265 195.510204','72.6530612 195.102041 69.7959184 159.183673 65.3061224 158.367347 64.0816327 162.44898 64.0816327 165.306122 65.7142857 177.142857','35.5102041 158.367347 35.9183673 162.44898 35.9183673 166.938776 35.1020408 172.244898 35.1020408 176.734694 32.244898 182.040816 30.6122449 187.346939 26.9387755 194.693878 27.3469388 187.755102 28.1632653 180.408163 28.5714286 175.510204 28.9795918 169.795918 29.7959184 164.081633 30.2040816 158.77551'],
        forearms:   ['6.12244898 88.5714286 10.2040816 75.1020408 14.6938776 70.2040816 16.3265306 74.2857143 19.1836735 73.4693878 4.48979592 97.5510204 0 100','84.4897959 69.7959184 83.2653061 73.4693878 80 73.0612245 95.1020408 98.3673469 100 100.408163 93.4693878 89.3877551 89.7959184 76.3265306','77.5510204 72.244898 77.5510204 77.5510204 80.4081633 84.0816327 85.3061224 89.7959184 92.244898 101.22449 94.6938776 99.5918367','6.93877551 101.22449 13.4693878 90.6122449 18.7755102 84.0816327 21.6326531 77.1428571 21.2244898 71.8367347 4.89795918 98.7755102']
    };

    const POST = {
        head:       ['50.6382979 0 45.9574468 0.85106383 40.8510638 5.53191489 40.4255319 12.7659574 45.106383 20 55.7446809 20 59.1489362 13.6170213 59.5744681 4.68085106 55.7446809 1.27659574'],
        traps:      ['44.6808511 21.7021277 47.6595745 21.7021277 47.2340426 38.2978723 47.6595745 64.6808511 38.2978723 53.1914894 35.3191489 40.8510638 31.0638298 36.5957447 39.1489362 33.1914894 43.8297872 27.2340426','52.3404255 21.7021277 55.7446809 21.7021277 56.5957447 27.2340426 60.8510638 32.7659574 68.9361702 36.5957447 64.6808511 40.4255319 61.7021277 53.1914894 52.3404255 64.6808511 53.1914894 38.2978723'],
        rearDelts:  ['29.3617021 37.0212766 22.9787234 39.1489362 17.4468085 44.2553191 18.2978723 53.6170213 24.2553191 49.3617021 27.2340426 46.3829787','71.0638298 37.0212766 78.2978723 39.5744681 82.5531915 44.6808511 81.7021277 53.6170213 74.893617 48.9361702 72.3404255 45.106383'],
        back:       ['31.0638298 38.7234043 28.0851064 48.9361702 28.5106383 55.3191489 34.0425532 75.3191489 47.2340426 71.0638298 47.2340426 66.3829787 36.5957447 54.0425532 33.6170213 41.2765957','68.9361702 38.7234043 71.9148936 49.3617021 71.4893617 56.1702128 65.9574468 75.3191489 52.7659574 71.0638298 52.7659574 66.3829787 63.4042553 54.4680851 66.3829787 41.7021277'],
        triceps:    ['26.8085106 49.787234 17.8723404 55.7446809 14.4680851 72.3404255 16.5957447 81.7021277 21.7021277 63.8297872 26.8085106 55.7446809','73.6170213 50.212766 82.1276596 55.7446809 85.9574468 73.1914894 83.4042553 82.1276596 77.8723404 62.9787234 73.1914894 55.7446809','26.8085106 58.2978723 26.8085106 68.5106383 22.9787234 75.3191489 19.1489362 77.4468085 22.5531915 65.5319149','72.7659574 58.2978723 77.0212766 64.6808511 80.4255319 77.4468085 76.5957447 75.3191489 72.7659574 68.9361702'],
        lowerBack:  ['47.6595745 72.7659574 34.4680851 77.0212766 35.3191489 83.4042553 49.3617021 102.12766 46.8085106 82.9787234','52.3404255 72.7659574 65.5319149 77.0212766 64.6808511 83.4042553 50.6382979 102.12766 53.1914894 83.8297872'],
        forearms:   ['86.3829787 75.7446809 91.0638298 83.4042553 93.1914894 94.0425532 100 106.382979 96.1702128 104.255319 88.0851064 89.3617021 84.2553191 83.8297872','13.6170213 75.7446809 8.93617021 83.8297872 6.80851064 93.6170213 0 106.382979 3.82978723 104.255319 12.3404255 88.5106383 15.7446809 82.9787234','81.2765957 79.5744681 77.4468085 77.8723404 79.1489362 84.6808511 91.0638298 103.829787 93.1914894 108.93617 94.4680851 104.680851','18.7234043 79.5744681 22.1276596 77.8723404 20.8510638 84.2553191 9.36170213 102.978723 6.80851064 108.510638 5.10638298 104.680851'],
        glutes:     ['44.6808511 99.5744681 30.212766 108.510638 29.787234 118.723404 31.4893617 125.957447 47.2340426 121.276596 49.3617021 114.893617','55.3191489 99.1489362 51.0638298 114.468085 52.3404255 120.851064 68.0851064 125.957447 69.787234 119.148936 69.3617021 108.510638'],
        abductor:   ['48.0851064 122.978723 44.6808511 122.978723 41.2765957 125.531915 45.106383 144.255319 48.5106383 135.744681 48.9361702 129.361702','51.9148936 122.553191 55.7446809 123.404255 59.1489362 125.957447 54.893617 144.255319 51.9148936 136.170213 51.0638298 129.361702'],
        hamstrings: ['28.9361702 122.12766 31.0638298 129.361702 36.5957447 125.957447 35.3191489 135.319149 34.4680851 150.212766 29.3617021 158.297872 28.9361702 146.808511 27.6595745 141.276596 27.2340426 131.489362','71.4893617 121.702128 69.3617021 128.93617 63.8297872 125.957447 65.5319149 136.595745 66.3829787 150.212766 71.0638298 158.297872 71.4893617 147.659574 72.7659574 142.12766 73.6170213 131.914894','38.7234043 125.531915 44.2553191 145.957447 40.4255319 166.808511 36.1702128 152.765957 37.0212766 135.319149','61.7021277 125.531915 63.4042553 136.170213 64.2553191 153.191489 60 166.808511 56.1702128 146.382979'],
        knees:      ['34.4680851 153.191489 31.0638298 159.148936 33.6170213 166.382979 37.4468085 162.553191','66.3829787 153.617021 62.9787234 162.978723 66.8085106 166.382979 69.3617021 159.148936'],
        calves:     ['29.3617021 160.425532 28.5106383 167.234043 24.6808511 179.574468 23.8297872 192.765957 25.5319149 197.021277 28.5106383 193.191489 29.787234 180 31.9148936 171.06383 31.9148936 166.808511','37.4468085 165.106383 35.3191489 167.659574 33.1914894 171.914894 31.0638298 180.425532 30.212766 191.914894 34.0425532 200 38.7234043 190.638298 39.1489362 168.93617','62.9787234 165.106383 61.2765957 168.510638 61.7021277 190.638298 66.3829787 199.574468 70.6382979 191.914894 68.9361702 179.574468 66.8085106 170.212766','70.6382979 160.425532 72.3404255 168.510638 75.7446809 179.148936 76.5957447 192.765957 74.4680851 196.595745 72.3404255 193.617021 70.6382979 179.574468 68.0851064 168.085106'],
        soleus:     ['28.5106383 195.744681 30.212766 195.744681 33.6170213 201.702128 30.6382979 220 28.5106383 213.617021 26.8085106 198.297872','69.787234 195.744681 71.9148936 195.744681 73.6170213 198.297872 71.9148936 213.191489 70.212766 219.574468 67.2340426 202.12766']
    };

    // Map our tracking keys to the correct polygon arrays
    const ANT_TRACK = {
        chest:      ANT.chest,
        core:       ANT.abs.concat(ANT.obliques),
        biceps:     ANT.biceps,
        triceps:    ANT.triceps,
        frontDelts: ANT.frontDelts,
        quads:      ANT.quads,
        calves:     ANT.calves,
        forearms:   ANT.forearms
    };
    const POST_TRACK = {
        traps:      POST.traps,
        rearDelts:  POST.rearDelts,
        back:       POST.back,
        triceps:    POST.triceps,
        lowerBack:  POST.lowerBack,
        glutes:     POST.glutes,
        hamstrings: POST.hamstrings,
        calves:     POST.calves.concat(POST.soleus),
        forearms:   POST.forearms
    };

    function polyStr(pts, fill) {
        return pts.map(function(p) { return '<polygon points="' + p + '" fill="' + fill + '" stroke="none"/>'; }).join('');
    }

    function bodyFrontSVG(d, mx) {
        var BASE = '#2d2d36';
        var svg = '<svg viewBox="0 0 100 220" width="90" height="198" xmlns="http://www.w3.org/2000/svg" style="background:#17171b;border-radius:6px;">';
        Object.values(ANT).forEach(function(pts) { svg += polyStr(pts, BASE); });
        Object.keys(ANT_TRACK).forEach(function(muscle) {
            if (d[muscle] > 0) svg += polyStr(ANT_TRACK[muscle], mc(d[muscle], mx));
        });
        svg += '<text x="50" y="213" style="fill:var(--text-muted)" font-size="7" text-anchor="middle" font-family="Inter,sans-serif">FRONT</text>';
        svg += '</svg>';
        return svg;
    }

    function bodyBackSVG(d, mx) {
        var BASE = '#2d2d36';
        var svg = '<svg viewBox="0 0 100 220" width="90" height="198" xmlns="http://www.w3.org/2000/svg" style="background:#17171b;border-radius:6px;">';
        Object.values(POST).forEach(function(pts) { svg += polyStr(pts, BASE); });
        Object.keys(POST_TRACK).forEach(function(muscle) {
            if (d[muscle] > 0) svg += polyStr(POST_TRACK[muscle], mc(d[muscle], mx));
        });
        svg += '<text x="50" y="213" style="fill:var(--text-muted)" font-size="7" text-anchor="middle" font-family="Inter,sans-serif">BACK</text>';
        svg += '</svg>';
        return svg;
    }

    // Pretty muscle names for legend
    const MUSCLE_LABELS = {
        chest:'Chest', quads:'Quads', hamstrings:'Hamstrings', back:'Back', glutes:'Glutes',
        frontDelts:'Front Delts', rearDelts:'Rear Delts', triceps:'Triceps', biceps:'Biceps',
        core:'Core', forearms:'Forearms', calves:'Calves', traps:'Traps', lowerBack:'Lower Back'
    };

    window.showHeatmapTooltip = function(e, dateKey) {
        const data = (window.heatmapMuscleData || {})[dateKey];
        if (!data || Object.keys(data).length === 0) return;
        e.stopPropagation();

        const existing = document.getElementById('heatmap-tooltip');
        if (existing) existing.remove();

        const maxV = Math.max(...Object.values(data));
        const entries = Object.entries(data).filter(([,v]) => v > 0).sort((a, b) => b[1] - a[1]);
        const totalVol = entries.reduce((s, [,v]) => s + v, 0);

        const [y, m, day] = dateKey.split('-');
        const label = new Date(+y, +m - 1, +day).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

        // Legend: top muscles with colored dots
        const legend = entries.slice(0, 6).map(([muscle, vol]) => {
            const pct = Math.round(vol / totalVol * 100);
            const color = mc(vol, maxV);
            return `<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;">
                <div style="width:6px;height:6px;border-radius:50%;background:${color};flex-shrink:0;"></div>
                <span style="color:var(--text-muted);font-size:9px;flex:1;">${MUSCLE_LABELS[muscle] || muscle}</span>
                <span style="color:var(--text-main);font-size:9px;font-weight:700;">${pct}%</span>
            </div>`;
        }).join('');

        const tip = document.createElement('div');
        tip.id = 'heatmap-tooltip';
        tip.innerHTML = `
            <div style="font-size:11px;font-weight:800;color:var(--teal,#14b8a6);margin-bottom:8px;letter-spacing:0.5px;text-align:center;">${label}</div>
            <div style="display:flex;gap:4px;justify-content:center;margin-bottom:8px;">
                ${bodyFrontSVG(data, maxV)}
                ${bodyBackSVG(data, maxV)}
            </div>
            <div style="border-top:1px solid #2a2a2e;padding-top:6px;">
                ${legend}
            </div>
            <div style="text-align:center;margin-top:4px;font-size:8px;color:var(--text-muted);opacity:0.75;">${kgDisp(totalVol, 0).toLocaleString('en-US')} ${unitSuffix()} total</div>`;
        tip.style.cssText = `position:fixed;background:var(--card);border:1px solid var(--border);border-radius:12px;padding:12px;z-index:9999;box-shadow:0 8px 24px rgba(0,0,0,0.6);pointer-events:none;`;

        document.body.appendChild(tip);

        const rect = e.target.getBoundingClientRect();
        const tipW = tip.offsetWidth;
        const tipH = tip.offsetHeight;
        let left = rect.left + rect.width / 2 - tipW / 2;
        let top = rect.top - tipH - 8;
        if (left < 8) left = 8;
        if (left + tipW > window.innerWidth - 8) left = window.innerWidth - tipW - 8;
        if (top < 8) top = rect.bottom + 8;
        tip.style.left = left + 'px';
        tip.style.top = top + 'px';

        setTimeout(() => document.addEventListener('click', () => {
            const t = document.getElementById('heatmap-tooltip');
            if (t) t.remove();
        }, { once: true }), 0);
    };

    function renderHistory() {
            renderHeatmap();
            const historyContainer = document.getElementById('history-container');
            let history = safeParse('workoutHistory', []);

            if (history.length === 0) {
                historyContainer.innerHTML = '<div class="empty-history">No sessions yet. Finish a workout and it shows up here.</div>';
                return;
            }

            // Slice the array based on the current limit (defaults to 3)
            const limit = window.historyDisplayLimit || 3;
            const visibleHistory = history.slice(0, limit);

            // The heaviest loaded set of a session is its headline (bodyweight-only sets carry no load).
            const topSetOf = log => {
                let top = null;
                (log.details || []).forEach(ex => (ex.sets || []).forEach(set => {
                    const load = parseFloat(set.load) || 0;
                    if (load > 0 && (!top || load > top.load)) top = { name: ex.name, load, reps: set.reps };
                }));
                return top;
            };
            const dateOf = log => {
                const ts = parseInt(log.id);
                const d = ts > 1e11 ? new Date(ts) : new Date(log.date);
                return isNaN(d) ? null : d;
            };

            let html = visibleHistory.map(log => {
                let detailsHtml = '';
                if (log.details && log.details.length > 0) {
                    detailsHtml = `<div class="history-details">`;
                    log.details.forEach(ex => {
                        detailsHtml += `<div class="hd-ex-name">${escapeHtml(ex.name)}</div>`;
                        ex.sets.forEach((set, i) => {
                            const load = parseFloat(set.load) || 0;
                            detailsHtml += `
                            <div class="hd-set-row">
                                <span class="hd-n">${i+1}</span>
                                <span class="hd-load">${load > 0 ? `${kgDisp(load)}<small> ${unitSuffix()}</small> × ` : ''}${escapeHtml(set.reps)}${load > 0 ? '' : '<small> reps</small>'}</span>
                                <span class="hd-rpe">${set.rpe ? `RPE ${escapeHtml(set.rpe)}` : ''}</span>
                            </div>`;
                            if (set.note) detailsHtml += `<div style="font-size:11px;color:var(--text-muted);font-style:italic;padding:0 0 6px 12px;">↳ ${escapeHtml(set.note)}</div>`;
                            if (videoAnalysisCaption(set.videoAnalysis)) detailsHtml += `<div class="video-set-summary">${videoAnalysisCaption(set.videoAnalysis)}</div>`;
                        });
                    });
                    detailsHtml += `</div>`;
                } else {
                    detailsHtml = `<div class="history-details"><p class="hd-empty">This older log has no set-by-set details.</p></div>`;
                }

                const dur = fmtDuration(log.duration);
                const volDisplay = `${kgDisp(log.volume, 0).toLocaleString('en-US')} ${unitSuffix()}`;
                const when = dateOf(log);
                const top = topSetOf(log);
                const where = `${escapeHtml(log.programName)}, week ${escapeHtml(log.week)} day ${escapeHtml(log.day)}`;
                const facts = [`${escapeHtml(log.sets)} sets`, dur, log.volume > 0 ? volDisplay : ''].filter(Boolean).join(', ');
                return `
                <div class="swipe-wrapper hist-swipe">
                    <div class="swipe-delete-bg" style="right:15px;">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    </div>
                    <details class="history-card hist-swipable" data-id="${escapeHtml(log.id || '')}" data-key="${escapeHtml(log.key || '')}">
                        <summary class="history-summary">
                            <span class="history-date" aria-label="${escapeHtml(log.date)}">${when
                                ? `<span class="hs-day">${when.getDate()}</span><span class="hs-mon">${when.toLocaleDateString('en-US', { month: 'short' })}</span>`
                                : `<span class="hs-mon">${escapeHtml(log.date)}</span>`}</span>
                            <span class="history-body">
                                <span class="history-where">${where}</span>
                                <span class="history-title">${top
                                    ? `${escapeHtml(top.name)} <span class="history-top">${kgDisp(top.load)} × ${escapeHtml(top.reps)}</span>`
                                    : escapeHtml(log.programName)}</span>
                                <span class="history-stats">${facts}</span>
                                ${log.note ? `<span class="history-note">${escapeHtml(log.note)}</span>` : ''}
                            </span>
                            <svg class="history-chevron" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
                        </summary>
                        ${detailsHtml}
                    </details>
                </div>
                `;
            }).join('');

            // Render Clean Pagination Buttons
            let buttonsHtml = '<div class="history-more">';
            let showButtons = false;

            // Show "Show Less" if expanded
            if (limit > 3) {
                buttonsHtml += `<button class="history-more-btn" onclick="collapseHistory()">Show fewer</button>`;
                showButtons = true;
            }

            // Show "See More" if there's more history
            if (history.length > limit) {
                buttonsHtml += `<button class="history-more-btn" onclick="loadMoreHistory()">Show ${Math.min(history.length - limit, 10)} more</button>`;
                showButtons = true;
            }

            buttonsHtml += '</div>';

            if (showButtons) html += buttonsHtml;

            historyContainer.innerHTML = html;
            setupHistorySwipe();
        }

        function setupHistorySwipe() {
            document.querySelectorAll('.hist-swipable').forEach(el => {
                let startX = 0, startY = 0, currentX = 0, isDragging = false, isScrolling = false;

                const startDrag = (e) => {
                    if (e.target.closest('button')) return;
                    startX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
                    startY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                    isDragging = true; isScrolling = false;
                    el.classList.add('swiping');
                };

                const moveDrag = (e) => {
                    if (!isDragging) return;
                    const clientX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
                    const clientY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                    const diffX = clientX - startX;
                    const diffY = Math.abs(clientY - startY);
                    if (!isScrolling && diffY > 10 && diffY > Math.abs(diffX)) isScrolling = true;
                    if (isScrolling) return;
                    currentX = diffX;
                    if (currentX < 0) {
                        if (e.cancelable) e.preventDefault();
                        el.style.transform = `translateX(${currentX}px)`;
                    }
                };

                const endDrag = () => {
                    if (!isDragging) return;
                    isDragging = false;
                    el.classList.remove('swiping');
                    const moved = Math.abs(currentX) > 5;
                    if (!isScrolling && currentX < -80) {
                        el.style.transform = `translateX(-100%)`;
                        const id = el.dataset.id, key = el.dataset.key;
                        showUndoToast('Session deleted', () => deleteHistoryLog(id, key), () => { el.style.transition = 'transform 0.3s ease'; el.style.transform = 'translateX(0)'; setTimeout(() => el.style.transition = '', 300); });
                    } else {
                        el.style.transform = `translateX(0px)`;
                    }
                    if (moved && !isScrolling) {
                        el.dataset.swipeMoved = '1';
                        setTimeout(() => delete el.dataset.swipeMoved, 100);
                    }
                    currentX = 0;
                };

                el.addEventListener('touchstart', startDrag, {passive: true});
                el.addEventListener('touchmove', moveDrag, {passive: false});
                el.addEventListener('touchend', endDrag);
                el.addEventListener('mousedown', startDrag);
                el.addEventListener('mousemove', moveDrag);
                el.addEventListener('mouseup', endDrag);
                el.addEventListener('mouseleave', endDrag);
                el.addEventListener('click', (e) => { if (el.dataset.swipeMoved) e.preventDefault(); });
            });
        }

        window.loadMoreHistory = function() {
            window.historyDisplayLimit = (window.historyDisplayLimit || 3) + 5; 
            renderHistory();
        };

        window.collapseHistory = function() {
            window.historyDisplayLimit = 3; 
            renderHistory();
            window.scrollTo({ top: 0, behavior: 'smooth' }); // Smoothly snaps back to the top!
        };

        let _undoTimer = null;
        let _undoDismiss = null;
        function flushPendingUndo() {
            if (_undoDismiss) _undoDismiss(true);
        }
        function showUndoToast(label, onCommit, onUndo) {
            // Replacing a toast ends the previous undo window; commit that deletion.
            flushPendingUndo();
            const existing = document.getElementById('undo-toast');
            if (existing) existing.remove();
            const toast = document.createElement('div');
            toast.id = 'undo-toast';
            toast.innerHTML = `<span>${label}</span><button id="undo-toast-btn">UNDO</button>`;
            document.body.appendChild(toast);
            requestAnimationFrame(() => toast.classList.add('show'));
            let dismissed = false;
            const dismiss = (commit) => {
                if (dismissed) return;
                dismissed = true;
                clearTimeout(_undoTimer); _undoTimer = null;
                _undoDismiss = null;
                toast.classList.remove('show');
                setTimeout(() => { if (toast.parentNode) toast.remove(); }, 250);
                if (commit) onCommit(); else if (onUndo) onUndo();
            };
            _undoDismiss = dismiss;
            document.getElementById('undo-toast-btn').onclick = () => dismiss(false);
            _undoTimer = setTimeout(() => dismiss(true), 4000);
        }

        // Deleting a history CARD removes that log. It used to also delete
        // completedDays[key] and the whole saved session blob, so removing an old
        // duplicate log un-completed the program day and wiped the set data for the
        // session you were currently in. The day is only un-completed when no other
        // log still covers it.
        function deleteHistoryLog(id, key) {
            flushSessionState();
            workoutHistoryCache = workoutHistoryCache.filter(h => String(h.id) !== String(id));
            saveHistory();
            // A repeated day can have several history entries and a new active session.
            // Deleting one old log must preserve those other sessions and their inputs.
            if (!workoutHistoryCache.some(h => h.key === key)) {
                delete completedDays[key];
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                if (!activeWorkout || activeWorkout.key !== key) localStorage.removeItem(key);
            }
            renderHistory();
            updateDashboard();
            renderDayPills();
        }

        // --- PROGRAM MANAGEMENT FUNCTIONS ---
        window.openSwitchProgramModal = function() {
            document.getElementById('spm-subtitle').textContent = `Current position (W${selectedWeek} D${selectedDay}) will be carried over where possible.`;

            const programs = Object.keys(db).filter(pid => !pid.startsWith('Custom_') && pid !== currentProgram);
            const list = document.getElementById('spm-list');

            if (programs.length === 0) {
                list.innerHTML = '<p style="color:var(--text-muted);font-size:14px;text-align:center;">No other programs available.</p>';
            } else {
                list.innerHTML = programs.map(pid => {
                    const name = db[pid].name || pid;
                    const weeks = Object.keys(db[pid].weeks).sort((a, b) => a - b);
                    const targetWeek = weeks.includes(selectedWeek) ? selectedWeek : weeks[weeks.length - 1];
                    const days = Object.keys(db[pid].weeks[targetWeek] || {}).sort((a, b) => a - b);
                    const targetDay = days.includes(selectedDay) ? selectedDay : days[days.length - 1];
                    const samePos = targetWeek === selectedWeek && targetDay === selectedDay;
                    const badge = samePos
                        ? `<span style="color:var(--teal);font-size:11px;font-weight:700;flex-shrink:0;">W${targetWeek} D${targetDay} ✓</span>`
                        : `<span style="color:var(--accent);font-size:11px;font-weight:700;flex-shrink:0;">→ W${targetWeek} D${targetDay}</span>`;
                    return `<button class="reset-btn" style="justify-content:space-between;" onclick="switchToProgram('${escapeJsAttr(pid)}')">
                        <span style="font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(name)}</span>
                        ${badge}
                    </button>`;
                }).join('');
            }

            document.getElementById('switch-program-modal').style.display = 'flex';
        };

        window.switchToProgram = async function(newProgramId) {
            if (!db[newProgramId]) return;

            const weeks = Object.keys(db[newProgramId].weeks).sort((a, b) => a - b);
            const targetWeek = weeks.includes(selectedWeek) ? selectedWeek : weeks[weeks.length - 1];
            const days = Object.keys(db[newProgramId].weeks[targetWeek] || {}).sort((a, b) => a - b);
            const targetDay = days.includes(selectedDay) ? selectedDay : days[days.length - 1];

            // Switching used to drop an in-progress session with no warning AND without
            // reverting its snapshot, so PRs and 1RMs set during the abandoned workout
            // stuck around. Now it asks, and reverts exactly like cancelActiveWorkout.
            if (activeWorkout) {
                const ok = await showConfirm(
                    'Discard active workout?',
                    'You have a session in progress. Switching programs will discard it and revert any PRs set during it.',
                    'Discard & Switch', 'Keep Lifting', true
                );
                if (!ok) return;
                delete completedDays[activeWorkout.key];
                discardActiveWorkout();
            }

            // Mark all days before the target position as completed in the new program
            // so the "next workout" pointer and progress bar land on the right day
            let reached = false;
            for (const w of weeks) {
                if (reached) break;
                const wDays = Object.keys(db[newProgramId].weeks[w] || {}).sort((a, b) => a - b);
                for (const d of wDays) {
                    if (w === targetWeek && d === targetDay) { reached = true; break; }
                    completedDays[`${newProgramId}_w${w}_d${d}`] = true;
                }
            }
            localStorage.setItem('completedDays', JSON.stringify(completedDays));

            currentProgram = newProgramId;
            selectedWeek = targetWeek;
            selectedDay = targetDay;
            localStorage.setItem('activeProgram', newProgramId);

            document.getElementById('switch-program-modal').style.display = 'none';

            renderWeekPills();
            renderDayPills();
            renderWorkout();
            updateDashboard();
            updateLibraryUI();
        };

        async function stopProgram() {
            const confirmed = await showConfirm(
                "Stop Program?",
                "This will exit the program and remove it from your Active status. Your history is safe.",
                "Stop & Exit",
                "Cancel",
                true
            );
            if(confirmed) {
                discardActiveWorkout();
                currentProgram = null;
                localStorage.removeItem('activeProgram');
                updateLibraryUI();
                switchTab('home-screen');
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        }

        async function clearCurrentDay() {
            const confirmed = await showConfirm(
                "Reset Day?",
                "This will clear all weights, RPEs, and checkmarks for this specific workout.",
                "Reset Day",
                "Cancel",
                true
            );
            if (confirmed) {
                const key = getWorkoutKey();
                
                // REVERT ENGINE: Restore the snapshot if resetting the currently active day
                flushSessionState();
                if (activeWorkout && activeWorkout.key === key) discardActiveWorkout();

                localStorage.removeItem(key);
                delete completedDays[key];
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                renderDayPills();
                renderWorkout(); 
                updateBanners();
                closeTimer();
                updateDashboard();
            }
        }

        async function clearCurrentWeek() {
            const confirmed = await showConfirm(
                "Reset Week?",
                "This will clear all weights and checkmarks for ALL days in Week " + selectedWeek + ".",
                "Reset Week",
                "Cancel",
                true
            );
            if(confirmed) {
                flushSessionState();
                const days = Object.keys(db[currentProgram]?.weeks[selectedWeek] || {});
                days.forEach(d => {
                    const key = `${currentProgram}_w${selectedWeek}_d${d}`;
                    localStorage.removeItem(key);
                    delete completedDays[key];
                });
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                if(activeWorkout && activeWorkout.program === currentProgram && activeWorkout.week === selectedWeek) {
                    discardActiveWorkout();
                }
                renderDayPills();
                renderWorkout();
                updateDashboard();
            }
        }

        async function clearCurrentProgram() {
            const confirmed = await showConfirm(
                "Reset Entire Program?",
                "This will wipe all progress for this entire program block. You will start fresh from Week 1.",
                "Reset Program",
                "Cancel",
                true
            );
            if(confirmed) {
                flushSessionState();
                const weeks = Object.keys(db[currentProgram]?.weeks || {});
                weeks.forEach(w => {
                    const days = Object.keys(db[currentProgram]?.weeks[w] || {});
                    days.forEach(d => {
                        const key = `${currentProgram}_w${w}_d${d}`;
                        localStorage.removeItem(key);
                        delete completedDays[key];
                    });
                });
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                // Clear program-level exercise swaps and Myo/Drop modes so DB originals are restored
                localStorage.removeItem(`programSwaps_${currentProgram}`);
                localStorage.removeItem(`programModes_${currentProgram}`);
                if(activeWorkout && activeWorkout.program === currentProgram) {
                    discardActiveWorkout();
                }
                renderWeekPills();
                renderDayPills();
                renderWorkout();
                updateDashboard();
            }
        }

        async function clearAllPRs() {
            const confirmed = await showConfirm(
                "Factory Reset?",
                "This will delete workout history, PRs, programs, and progress photos. Backup connection and display preferences will be kept. This cannot be undone.",
                "Wipe Everything",
                "Cancel",
                true
            );
            if (confirmed) {
                const keep = {};
                ['gistPAT', 'gistId', 'appTheme', 'bgMode', 'preferredUnit',
                 'timerSoundEnabled', 'ttsEnabled'].forEach(k => {
                    const value = localStorage.getItem(k);
                    if (value !== null) keep[k] = value;
                });
                // Remove photos before clearing their privacy-lock settings.
                await setDB('progressPictures', []);
                await setDB('workoutHistory', []);
                discardActiveWorkout();
                flushSessionState();
                localStorage.clear();
                Object.keys(keep).forEach(k => localStorage.setItem(k, keep[k]));
                workoutHistoryCache = [];
                
                completedDays = {};
                activeWorkout = null;
                currentProgram = null;
                selectedWeek = null;
                selectedDay = null;
                renderStats();
                checkOnboarding();
                updateDashboard();
                updateLibraryUI();
                
                renderHistory();
                if (typeof drawChart === 'function') drawChart();
            }
        }

        window.updateManual1RM = function(exName, val) {
            let global1RMs = safeParse('global1RMs', {});
            let num = parseFloat(val);
            if (num > 0) {
                global1RMs[exName] = num;
            } else {
                delete global1RMs[exName]; // clearing the field removes the row instead of leaving a dead 0
            }
            localStorage.setItem('global1RMs', JSON.stringify(global1RMs));
        };

        // --- Variation ref 1RM as a % of its parent lift (e.g. "Larsen Press (bench)") ---
        // Clicking the parenthetical opens a slider modal; confirming stores a fixed ref 1RM
        // snapshot for the variation = chosen % * the parent lift's current ref 1RM.
        function renderVariationPct(pct) {
            const st = window.variationPctState;
            if (!st) return;
            const slider = document.getElementById('vpct-slider');
            if (slider) slider.value = pct;
            const kg = Math.round((st.parentRM * pct / 100) * 2) / 2; // nearest 0.5 kg
            document.getElementById('vpct-value').textContent = pct + '%';
            document.getElementById('vpct-result').textContent = kgDisp(kg) + ' ' + unitSuffix();
            st.pct = pct;
            st.kg = kg;
        }

        window.setVariationPct = function(pct) {
            pct = Math.max(75, Math.min(125, Math.round(pct)));
            renderVariationPct(pct);
        };

        window.nudgeVariationPct = function(delta) {
            const cur = (window.variationPctState && window.variationPctState.pct) || 100;
            setVariationPct(cur + delta);
        };

        // Slider drag handler: gently magnetises to multiples of 5 (within 1%) so clean
        // values like 100% are easy to land on. Fine values (96/97/98/102/103…) are still
        // reachable by dragging, or exactly via the +/- buttons which skip the magnet.
        window.onVariationPctInput = function(v) {
            let pct = Math.round(parseFloat(v));
            const nearest5 = Math.round(pct / 5) * 5;
            if (Math.abs(pct - nearest5) <= 1) pct = nearest5;
            setVariationPct(pct);
        };

        window.openVariationPctModal = function(exIndex, exName, parentName) {
            const parentRM = getResolved1RM(parentName);
            if (!(parentRM > 0)) {
                showNotice('Reference 1RM needed', `Set a reference 1RM for ${parentName} first, then link this variation to it.`);
                return;
            }
            const currentRM = getResolved1RM(exName);
            let startPct = 100;
            if (currentRM > 0) startPct = Math.round((currentRM / parentRM) * 100);
            window.variationPctState = { exName, parentName, parentRM };
            document.getElementById('vpct-sub').textContent =
                `% of ${parentName}'s ref 1RM (${kgDisp(parentRM)} ${unitSuffix()})`;
            setVariationPct(startPct);
            document.getElementById('variation-pct-modal').style.display = 'flex';
        };

        window.submitVariationPct = function() {
            const st = window.variationPctState;
            if (!st) return;
            updateManual1RM(normalizeExName(st.exName), st.kg);
            document.getElementById('variation-pct-modal').style.display = 'none';
            renderWorkout();
        };

        window.resetSpecificLift = async function(exName) {
            const confirmed = await showConfirm(
                "Reset Lift?",
                `This will permanently erase your 1RM and All-Time Best records for ${exName}.`,
                "Reset Lift",
                "Cancel",
                true
            );
            if (confirmed) {
                let r = safeParse('global1RMs', {}); delete r[exName]; localStorage.setItem('global1RMs', JSON.stringify(r));
                let b = safeParse('actualBests', {}); delete b[exName]; localStorage.setItem('actualBests', JSON.stringify(b));
                let w = safeParse('lastUsedWeights', {}); delete w[exName]; localStorage.setItem('lastUsedWeights', JSON.stringify(w));
                renderStats();
            } else {
                renderStats(); // Snaps the swiped card back to normal if cancelled
            }
        };
        window.deleteTopPR = function(exName) {
            const actualBests = safeParse('actualBests', {});
            const best = actualBests[exName];
            if (!best) { renderStats(); return; }
            const prHist = safeParse('prHistory', {});
            const remaining = (prHist[exName] || []).filter(e => e.date !== best.date);
            prHist[exName] = remaining;
            localStorage.setItem('prHistory', JSON.stringify(prHist));
            if (remaining.length === 0) {
                delete actualBests[exName];
            } else {
                const newBest = remaining.reduce((a, b) => b.e1rm > a.e1rm ? b : a, remaining[0]);
                actualBests[exName] = { weight: newBest.weight, reps: newBest.reps, e1rm: newBest.e1rm, date: newBest.date };
            }
            localStorage.setItem('actualBests', JSON.stringify(actualBests));
            renderStats();
        };
        function setupStatsSwipe() {
            const bindSwipe = (el, threshold, onTrigger) => {
                let startX = 0, startY = 0, currentX = 0, isDragging = false, isScrolling = false;
                
                const startDrag = (e) => {
                    if (e.target.tagName.toLowerCase() === 'input' || e.target.tagName.toLowerCase() === 'button' || e.target.closest('button')) return;
                    startX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
                    startY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                    isDragging = true; isScrolling = false;
                    el.classList.add('swiping');
                };
                
                const moveDrag = (e) => {
                    if (!isDragging) return;
                    let clientX = e.type.includes('mouse') ? e.clientX : e.touches[0].clientX;
                    let clientY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                    let diffX = clientX - startX;
                    let diffY = Math.abs(clientY - startY);
                    
                    if (!isScrolling && diffY > 10 && diffY > Math.abs(diffX)) isScrolling = true;
                    if (isScrolling) return;
                    
                    currentX = diffX;
                    if (currentX < 0) {
                        if (e.cancelable) e.preventDefault();
                        el.style.transform = `translateX(${currentX}px)`;
                    }
                };
                
                const endDrag = (e) => {
                    if (!isDragging) return;
                    isDragging = false;
                    el.classList.remove('swiping');
                    if (!isScrolling && currentX < threshold) {
                        el.style.transform = `translateX(-100%)`;
                        setTimeout(onTrigger, 200);
                    } else {
                        el.style.transform = `translateX(0px)`;
                    }
                    currentX = 0;
                };
                
                el.addEventListener('touchstart', startDrag, {passive: true});
                el.addEventListener('touchmove', moveDrag, {passive: false});
                el.addEventListener('touchend', endDrag);
                el.addEventListener('mousedown', startDrag);
                el.addEventListener('mousemove', moveDrag);
                el.addEventListener('mouseup', endDrag);
                el.addEventListener('mouseleave', endDrag);
            };

            document.querySelectorAll('.stat-swipable').forEach(el => {
                const exname = el.dataset.exname;
                bindSwipe(el, -80, () => showUndoToast('PR deleted', () => deleteTopPR(exname), () => { el.style.transition = 'transform 0.3s ease'; el.style.transform = 'translateX(0)'; setTimeout(() => el.style.transition = '', 300); }));
            });
        }
        // --- NEW: PHYSIQUE TRACKING ENGINE ---
        window.handlePictureUpload = function(event) {
            const file = event.target.files[0];
            if (!file) return;

            // Show loading state
            const gallery = document.getElementById('physique-gallery');
            if (gallery) gallery.innerHTML = '<div style="color: var(--accent); font-weight: 700; font-size: 13px;">Compressing and saving...</div>';

            const reader = new FileReader();
            reader.onload = function(e) {
                const img = new Image();
                img.onload = async function() {
                    const canvas = document.createElement('canvas');
                    const MAX_WIDTH = 600; // Optimal size for mobile grids without crushing DB
                    const MAX_HEIGHT = 800;
                    let width = img.width;
                    let height = img.height;

                    // Calculate aspect ratio
                    if (width > height) {
                        if (width > MAX_WIDTH) {
                            height *= MAX_WIDTH / width;
                            width = MAX_WIDTH;
                        }
                    } else {
                        if (height > MAX_HEIGHT) {
                            width *= MAX_HEIGHT / height;
                            height = MAX_HEIGHT;
                        }
                    }

                    canvas.width = width;
                    canvas.height = height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, width, height);
                    
                    // Compress to JPEG at 70% quality
                    const dataUrl = canvas.toDataURL('image/jpeg', 0.7);

                    let pics = await getDB('progressPictures', []);
                    pics.unshift({
                        id: Date.now().toString(),
                        date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
                        url: dataUrl
                    });
                    
                    await setDB('progressPictures', pics);
                    renderPhysiqueGallery();
                };
                img.src = e.target.result;
            };
            reader.readAsDataURL(file);
        };

        // --- PATTERN LOCK FOR PHYSIQUE GALLERY ---
        window.patternLockState = { sequence: [], isDrawing: false, savedPattern: null };

        window.getPatternLockSaved = function() {
            const raw = localStorage.getItem('physiquePattern');
            return raw ? JSON.parse(raw) : null;
        };

        window.togglePhysiquePrivacy = function() {
            const saved = getPatternLockSaved();
            if (window.physiquePrivacy && saved) {
                // Show pattern lock overlay to unlock
                showPatternLock('unlock');
            } else if (window.physiquePrivacy && !saved) {
                // No pattern set — first time, prompt to set one
                showPatternLock('set');
            } else {
                // Re-lock
                window.physiquePrivacy = true;
                const gallery = document.getElementById('physique-gallery');
                const btn = document.getElementById('privacy-toggle-btn');
                gallery.classList.add('privacy-hidden');
                btn.innerText = 'Show';
                btn.classList.remove('on');
            }
        };

        window.showPatternLock = function(mode) {
            // mode: 'set' (first time), 'unlock' (verify), 'confirm' (confirm new pattern)
            const existing = document.getElementById('pattern-lock-overlay');
            if (existing) existing.remove();

            const overlay = document.createElement('div');
            overlay.id = 'pattern-lock-overlay';
            overlay.className = 'pattern-lock-overlay';

            const title = mode === 'set' ? 'SET PATTERN' : mode === 'confirm' ? 'CONFIRM PATTERN' : mode === 'reset' ? 'CONFIRM RESET' : 'DRAW TO UNLOCK';
            const subtitle = mode === 'set' ? 'Draw a pattern to protect your photos' : mode === 'confirm' ? 'Draw the same pattern again' : mode === 'reset' ? 'Draw your current pattern to reset the lock' : '';

            overlay.innerHTML = `
                <div class="pattern-lock-modal">
                    <div class="pattern-lock-header">
                        <div class="pattern-lock-title">${title}</div>
                        <div class="pattern-lock-subtitle" id="pattern-subtitle">${subtitle}</div>
                    </div>
                    <div class="pattern-lock-grid" id="pattern-grid">
                        <svg class="pattern-lock-lines" id="pattern-lines" viewBox="0 0 240 240"></svg>
                        ${[0,1,2,3,4,5,6,7,8].map(i => {
                            const row = Math.floor(i / 3), col = i % 3;
                            const cx = col * 90 + 30, cy = row * 90 + 30;
                            return `<div class="pattern-dot" data-index="${i}" style="left:${cx - 20}px;top:${cy - 20}px;">
                                <div class="pattern-dot-inner"></div>
                                <div class="pattern-dot-ring"></div>
                            </div>`;
                        }).join('')}
                    </div>
                    <div class="pattern-lock-actions">
                        <button class="pattern-lock-btn pattern-lock-cancel" onclick="closePatternLock()">Cancel</button>
                        ${mode === 'unlock' ? '<button class="pattern-lock-btn pattern-lock-reset" onclick="resetPatternLock()">Reset Pattern</button>' : ''}
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            overlay.dataset.mode = mode;

            // Store first pattern for confirmation
            window.patternLockState.sequence = [];
            window.patternLockState.isDrawing = false;

            requestAnimationFrame(() => overlay.classList.add('visible'));
            setupPatternListeners();
        };

        window.setupPatternListeners = function() {
            const grid = document.getElementById('pattern-grid');
            if (!grid) return;
            const dots = grid.querySelectorAll('.pattern-dot');
            let activeSequence = [];
            let isDrawing = false;
            const lines = document.getElementById('pattern-lines');
            let liveLine = null;

            function getDotCenter(idx) {
                const row = Math.floor(idx / 3), col = idx % 3;
                return { x: col * 90 + 30, y: row * 90 + 30 };
            }

            function updateLines() {
                let svgContent = '';
                for (let i = 1; i < activeSequence.length; i++) {
                    const from = getDotCenter(activeSequence[i-1]);
                    const to = getDotCenter(activeSequence[i]);
                    svgContent += `<line x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" opacity="0.7"/>`;
                }
                if (liveLine) svgContent += liveLine;
                lines.innerHTML = svgContent;
            }

            function hitTest(x, y) {
                const rect = grid.getBoundingClientRect();
                const px = x - rect.left, py = y - rect.top;
                for (let i = 0; i < 9; i++) {
                    const c = getDotCenter(i);
                    const dx = px - c.x, dy = py - c.y;
                    if (Math.sqrt(dx*dx + dy*dy) < 30 && !activeSequence.includes(i)) {
                        return i;
                    }
                }
                return -1;
            }

            function activateDot(idx) {
                activeSequence.push(idx);
                dots[idx].classList.add('active');
                updateLines();
            }

            function onStart(e) {
                e.preventDefault();
                isDrawing = true;
                activeSequence = [];
                liveLine = null;
                dots.forEach(d => d.classList.remove('active', 'error', 'success'));
                lines.innerHTML = '';
                const subtitle = document.getElementById('pattern-subtitle');
                if (subtitle) { subtitle.textContent = ''; subtitle.classList.remove('error'); }

                const touch = e.touches ? e.touches[0] : e;
                const hit = hitTest(touch.clientX, touch.clientY);
                if (hit >= 0) activateDot(hit);
            }

            function onMove(e) {
                if (!isDrawing) return;
                e.preventDefault();
                const touch = e.touches ? e.touches[0] : e;
                const hit = hitTest(touch.clientX, touch.clientY);
                if (hit >= 0) activateDot(hit);

                // Live line from last dot to finger
                if (activeSequence.length > 0) {
                    const last = getDotCenter(activeSequence[activeSequence.length - 1]);
                    const rect = grid.getBoundingClientRect();
                    const px = touch.clientX - rect.left, py = touch.clientY - rect.top;
                    liveLine = `<line x1="${last.x}" y1="${last.y}" x2="${px}" y2="${py}" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" opacity="0.3"/>`;
                    updateLines();
                }
            }

            function onEnd(e) {
                if (!isDrawing) return;
                isDrawing = false;
                liveLine = null;
                updateLines();
                if (activeSequence.length < 3) {
                    showPatternError('Connect at least 3 dots');
                    return;
                }
                handlePatternComplete(activeSequence.slice());
            }

            grid.addEventListener('touchstart', onStart, { passive: false });
            grid.addEventListener('touchmove', onMove, { passive: false });
            grid.addEventListener('touchend', onEnd);
            grid.addEventListener('mousedown', onStart);
            grid.addEventListener('mousemove', onMove);
            grid.addEventListener('mouseup', onEnd);
        };

        window.showPatternError = function(msg) {
            const subtitle = document.getElementById('pattern-subtitle');
            if (subtitle) { subtitle.textContent = msg; subtitle.classList.add('error'); }
            const dots = document.querySelectorAll('#pattern-grid .pattern-dot.active');
            dots.forEach(d => { d.classList.add('error'); });
            const lines = document.getElementById('pattern-lines');
            if (lines) lines.querySelectorAll('line').forEach(l => l.setAttribute('stroke', 'var(--danger)'));
            setTimeout(() => {
                dots.forEach(d => d.classList.remove('active', 'error'));
                if (lines) lines.innerHTML = '';
                if (subtitle) subtitle.classList.remove('error');
            }, 600);
        };

        window.handlePatternComplete = function(seq) {
            const overlay = document.getElementById('pattern-lock-overlay');
            const mode = overlay ? overlay.dataset.mode : 'unlock';

            if (mode === 'set') {
                // Store temporarily for confirmation
                window.patternLockState.pendingPattern = seq;
                closePatternLock();
                setTimeout(() => showPatternLock('confirm'), 200);
            } else if (mode === 'confirm') {
                const pending = window.patternLockState.pendingPattern;
                if (pending && pending.join(',') === seq.join(',')) {
                    // Pattern confirmed — save it
                    localStorage.setItem('physiquePattern', JSON.stringify(seq));
                    closePatternLock();
                    unlockPhysique();
                } else {
                    showPatternError("Patterns don't match");
                }
            } else if (mode === 'reset') {
                // Reset mode — verify current pattern before wiping
                const saved = getPatternLockSaved();
                if (saved && saved.join(',') === seq.join(',')) {
                    const dots = document.querySelectorAll('#pattern-grid .pattern-dot.active');
                    dots.forEach(d => d.classList.add('success'));
                    const lines = document.getElementById('pattern-lines');
                    if (lines) lines.querySelectorAll('line').forEach(l => l.setAttribute('stroke', 'var(--teal)'));
                    setTimeout(() => {
                        localStorage.removeItem('physiquePattern');
                        closePatternLock();
                    }, 350);
                } else {
                    showPatternError('Wrong pattern');
                }
            } else {
                // Unlock mode — verify against saved
                const saved = getPatternLockSaved();
                if (saved && saved.join(',') === seq.join(',')) {
                    // Success animation
                    const dots = document.querySelectorAll('#pattern-grid .pattern-dot.active');
                    dots.forEach(d => d.classList.add('success'));
                    const lines = document.getElementById('pattern-lines');
                    if (lines) lines.querySelectorAll('line').forEach(l => l.setAttribute('stroke', 'var(--teal)'));
                    setTimeout(() => { closePatternLock(); unlockPhysique(); }, 350);
                } else {
                    showPatternError('Wrong pattern');
                }
            }
        };

        window.unlockPhysique = function() {
            window.physiquePrivacy = false;
            const gallery = document.getElementById('physique-gallery');
            const btn = document.getElementById('privacy-toggle-btn');
            if (gallery) gallery.classList.remove('privacy-hidden');
            if (btn) {
                btn.innerText = 'Hide';
                btn.classList.add('on');
            }
        };

        window.closePatternLock = function() {
            const overlay = document.getElementById('pattern-lock-overlay');
            if (overlay) {
                overlay.classList.remove('visible');
                setTimeout(() => overlay.remove(), 200);
            }
        };

        window.resetPatternLock = function() {
            // Require the current pattern to be drawn before wiping it
            closePatternLock();
            setTimeout(() => showPatternLock('reset'), 200);
        };

        window.renderPhysiqueGallery = async function() {
            const container = document.getElementById('physique-gallery');
            if (!container) return;

            // Enforce class on re-render just in case a new photo is uploaded
            if (window.physiquePrivacy) container.classList.add('privacy-hidden');
            else container.classList.remove('privacy-hidden');

            let pics = await getDB('progressPictures', []);
            
            if (pics.length === 0) {
                container.innerHTML = '<div style="color: var(--text-muted); font-style: italic; font-size: 14px; text-align: center; padding: 20px; width: 100%;">No progress pictures added yet.</div>';
                return;
            }

            let html = '<div style="display: flex; gap: 12px; overflow-x: auto; padding-bottom: 15px; padding-top: 5px; width: 100%; scroll-snap-type: x mandatory; scrollbar-width: none; -ms-overflow-style: none;">';
            html += '<style>#physique-gallery div::-webkit-scrollbar { display: none; }</style>'; // Hide scrollbar for webkit
            
            pics.forEach(pic => {
                html += `
                <div style="position: relative; flex-shrink: 0; width: 140px; scroll-snap-align: start; border-radius: 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.5);">
                    <img src="${pic.url}" style="width: 140px; height: 180px; object-fit: cover; border-radius: 12px; border: 1px solid var(--border); display: block;">
                    <div class="pic-date-label" style="position: absolute; bottom: 0; left: 0; right: 0; background: linear-gradient(to top, rgba(0,0,0,0.9), transparent); padding: 15px 8px 8px 8px; font-size: 11px; font-weight: 800; color: #fff; text-align: center; border-bottom-left-radius: 12px; border-bottom-right-radius: 12px; letter-spacing: 0.5px; transition: opacity 0.2s;">${pic.date}</div>
                    <button onclick="deleteProgressPicture('${pic.id}')" style="position: absolute; top: -6px; right: -6px; background: var(--danger); color: #fff; border: 2px solid var(--card); width: 26px; height: 26px; border-radius: 50%; font-size: 12px; font-weight: bold; display: flex; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 2px 5px rgba(0,0,0,0.5); z-index: 10;">✕</button>
                </div>`;
            });
            html += '</div>';
            
            container.innerHTML = html;
        };

        window.deleteProgressPicture = async function(id) {
            const confirmed = await showConfirm("Delete Picture?", "This will permanently remove this progress photo.", "Delete", "Cancel", true);
            if (confirmed) {
                let pics = await getDB('progressPictures', []);
                pics = pics.filter(p => p.id !== id);
                await setDB('progressPictures', pics);
                renderPhysiqueGallery();
            }
        };
        // ------------------------------------
        window.updateOfficialSBD = async function() {
            const confirmed = await showConfirm(
                "Lock Official Total?",
                "This will snapshot your current Squat, Bench Press, and Deadlift baselines and lock them in as your official SBD Total.",
                "Lock Total",
                "Cancel"
            );
            if (confirmed) {
                let global1RMs = safeParse('global1RMs', {});
                const newTotal = (global1RMs['Squat'] || 0) + (global1RMs['Bench Press'] || 0) + (global1RMs['Deadlift'] || 0);
                localStorage.setItem('officialSBDTotal', newTotal);
                renderStats();
            }
        };
        function rebuildPRHistoryFromWorkouts() {
            const history = workoutHistoryCache || [];
            if (history.length === 0) return;
            // One-time migration: wipe prHistory calculated with wrong RTS table
            if (!localStorage.getItem('prHistoryRTS_v2')) {
                localStorage.removeItem('prHistory');
                localStorage.setItem('prHistoryRTS_v2', '1');
            }
            const actualBests = safeParse('actualBests', {});
            const prHist = safeParse('prHistory', {});
            // Only rebuild for exercises missing prHistory
            const needsRebuild = Object.keys(actualBests).some(ex => !prHist[ex] || prHist[ex].length === 0);
            // One-time reconciliation of the All-Time vault (actualBests) against real logged history.
            const needsBestsSync = !localStorage.getItem('actualBestsHistorySync_v2');
            // One-time repair of PR timelines that stalled (missed PRs because a stale vault best
            // blocked live detection). Separate flag so it re-runs even though v2 already fired.
            const needsTimelineSync = !localStorage.getItem('prTimelineStaleSync_v1');
            if (!needsRebuild && !needsBestsSync && !needsTimelineSync) return;

            const calcE1RM = (w, r, rpe) => rtsE1RM(w, r, rpe);

            // Sort oldest-first
            const sorted = [...history].sort((a, b) => parseInt(a.id) - parseInt(b.id));
            const runningBest = {};
            const rebuilt = {};

            sorted.forEach(workout => {
                const ts = parseInt(workout.id) || Date.parse(workout.date) || 0;
                if (!workout.details) return;
                workout.details.forEach(ex => {
                    const exName = normalizeExName(ex.name);
                    if (!ex.sets) return;
                    ex.sets.forEach(set => {
                        const w = set.load || 0;
                        const r = Number(set.reps) || 0;
                        if (r <= 0 || r > PR_MAX_REPS) return;
                        const rpe = set.rpe;
                        let effectiveW = w;
                        if (isBodyweightExercise(exName)) {
                            const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                            if (bw > 0) effectiveW += bw;
                        }
                        const e1rm = calcE1RM(effectiveW, r, rpe);
                        if (e1rm <= 0) return;
                        const cur = runningBest[exName];
                        const isBetter = !cur || (e1rm - cur.e1rm) > 0.01 || (Math.abs(e1rm - cur.e1rm) <= 0.01 && w > cur.weight);
                        if (isBetter) {
                            runningBest[exName] = { weight: w, reps: r, e1rm: parseFloat(e1rm.toFixed(1)), date: ts };
                            if (!rebuilt[exName]) rebuilt[exName] = [];
                            rebuilt[exName].push({ weight: w, reps: r, e1rm: parseFloat(e1rm.toFixed(1)), date: ts });
                        }
                    });
                });
            });

            // Fill in missing prHistory from rebuilt data
            let changed = false;
            Object.keys(actualBests).forEach(ex => {
                if ((!prHist[ex] || prHist[ex].length === 0) && rebuilt[ex]) {
                    prHist[ex] = rebuilt[ex].slice(-30);
                    changed = true;
                }
            });
            if (changed) {
                localStorage.setItem('prHistory', JSON.stringify(prHist));
            }

            // Reconcile the All-Time vault (actualBests) with real logged history (one-time).
            // A legacy/stale best — e.g. an inflated e1RM from the old RTS table — can exceed
            // anything actually logged and permanently block new PRs from appearing in the vault
            // (the chart reads history directly so it already shows the true best). `runningBest`
            // holds each exercise's genuine top-e1RM set from history, so make the vault match it.
            if (needsBestsSync) {
                let bestsChanged = false;
                Object.keys(runningBest).forEach(ex => {
                    const hb = runningBest[ex];
                    const cur = actualBests[ex];
                    if (!cur || Math.abs((cur.e1rm || 0) - hb.e1rm) > 0.05 || cur.weight !== hb.weight || cur.reps !== hb.reps) {
                        actualBests[ex] = { weight: hb.weight, reps: hb.reps, e1rm: hb.e1rm, date: hb.date };
                        bestsChanged = true;
                    }
                });
                if (bestsChanged) localStorage.setItem('actualBests', JSON.stringify(actualBests));
                localStorage.setItem('actualBestsHistorySync_v2', '1');
            }

            // Repair stalled PR timelines: if a stale vault best blocked live PR detection, the
            // prHistory progression stopped growing (e.g. Bench stuck at an old date) even though
            // newer PRs exist in workout history. Rebuild ONLY those timelines whose recorded max
            // e1RM is below the true history max — squat/deadlift already match, so they're left as
            // is (no duplicates). Carry over any attached form video by matching weight+reps+day.
            if (needsTimelineSync) {
                let timelineChanged = false;
                Object.keys(rebuilt).forEach(ex => {
                    const rb = rebuilt[ex];
                    if (!rb || rb.length === 0) return;
                    const existing = prHist[ex] || [];
                    const existingMax = existing.reduce((m, e) => Math.max(m, e.e1rm || 0), 0);
                    const historyMax = rb.reduce((m, e) => Math.max(m, e.e1rm || 0), 0);
                    if (historyMax > existingMax + 0.05) {
                        const withVideo = existing.filter(e => e.videoUrl);
                        prHist[ex] = rb.slice(-30).map(e => {
                            const v = withVideo.find(o => o.weight === e.weight && o.reps === e.reps &&
                                localDateKey(new Date(o.date)) === localDateKey(new Date(e.date)));
                            return v ? { ...e, videoUrl: v.videoUrl } : e;
                        });
                        timelineChanged = true;
                    }
                });
                if (timelineChanged) localStorage.setItem('prHistory', JSON.stringify(prHist));
                localStorage.setItem('prTimelineStaleSync_v1', '1');
            }
        }

        // ── Feature 2: Muscle Volume Radar Chart ─────────────────────────────
        function buildMuscleRadarChart() {
            const RADAR_GROUPS = [
                { label: 'Quads',    keys: ['quads'] },
                { label: 'Glutes',   keys: ['glutes'] },
                { label: 'Hams',     keys: ['hamstrings'] },
                { label: 'Back',     keys: ['back', 'traps'] },
                { label: 'Chest',    keys: ['chest'] },
                { label: 'Shoulders',keys: ['frontDelts', 'rearDelts'] },
                { label: 'Arms',     keys: ['biceps', 'triceps', 'forearms'] },
                { label: 'Core',     keys: ['core'] },
            ];

            const volumes = Object.fromEntries(RADAR_GROUPS.map(g => [g.label, 0]));
            const cutoff = Date.now() - 28 * 24 * 60 * 60 * 1000;

            workoutHistoryCache.forEach(session => {
                const ts = session.id ? parseInt(session.id) : 0;
                if (ts < cutoff) return;
                (session.details || []).forEach(ex => {
                    const split = getMuscleSplit(ex.name);
                    if (!split) return;
                    const vol = ex.sets.reduce((s, set) => s + (parseFloat(set.load) || 0) * (parseInt(set.reps) || 0), 0);
                    if (vol <= 0) return;
                    RADAR_GROUPS.forEach(g => {
                        const share = g.keys.reduce((s, k) => s + (split[k] || 0), 0);
                        if (share > 0) volumes[g.label] += vol * share;
                    });
                });
            });

            const vals = RADAR_GROUPS.map(g => volumes[g.label]);
            const maxVal = Math.max(...vals, 1);
            const N = RADAR_GROUPS.length;
            const cx = 110, cy = 110, R = 80;

            const toXY = (i, ratio) => {
                const angle = (i / N) * 2 * Math.PI - Math.PI / 2;
                return { x: cx + Math.cos(angle) * R * ratio, y: cy + Math.sin(angle) * R * ratio };
            };

            // Concentric grid rings at 25%, 50%, 75%, 100%
            let gridSvg = '';
            [0.25, 0.5, 0.75, 1.0].forEach(r => {
                const pts = RADAR_GROUPS.map((_, i) => { const p = toXY(i, r); return `${p.x},${p.y}`; }).join(' ');
                gridSvg += `<polygon points="${pts}" fill="none" stroke="var(--border)" stroke-width="0.8" opacity="0.6"/>`;
            });

            // Axes
            let axesSvg = RADAR_GROUPS.map((_, i) => {
                const p = toXY(i, 1);
                return `<line x1="${cx}" y1="${cy}" x2="${p.x}" y2="${p.y}" stroke="var(--border)" stroke-width="0.8" opacity="0.6"/>`;
            }).join('');

            // Data polygon
            const dataPts = RADAR_GROUPS.map((g, i) => { const p = toXY(i, vals[i] / maxVal); return `${p.x},${p.y}`; }).join(' ');
            const dataFill = `<polygon points="${dataPts}" fill="rgba(var(--accent-rgb), 0.15)" stroke="var(--accent)" stroke-width="1.8" stroke-linejoin="round"/>`;

            // Labels
            const labelOffset = 18;
            let labelsSvg = RADAR_GROUPS.map((g, i) => {
                const angle = (i / N) * 2 * Math.PI - Math.PI / 2;
                const lx = cx + Math.cos(angle) * (R + labelOffset);
                const ly = cy + Math.sin(angle) * (R + labelOffset);
                const anchor = Math.abs(lx - cx) < 5 ? 'middle' : lx < cx ? 'end' : 'start';
                const hasSome = vals[i] > 0;
                return `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" font-size="9" font-weight="800" font-family="Sofia Sans,sans-serif" fill="${hasSome ? 'var(--text-main)' : 'var(--text-muted)'}">${g.label}</text>`;
            }).join('');

            const hasData = vals.some(v => v > 0);

            return `<div class="radar-card">
                <div class="radar-card-title">Last 28 days</div>
                ${hasData
                    ? `<div style="display:flex;justify-content:center;"><svg viewBox="0 0 220 220" width="220" height="220" style="overflow:visible;">${gridSvg}${axesSvg}${dataFill}${labelsSvg}</svg></div>`
                    : `<div style="color:var(--text-muted);font-size:13px;font-style:italic;text-align:center;padding:20px 0;">Complete some workouts to see your muscle volume distribution.</div>`}
            </div>`;
        }

        function renderStats() {
            rebuildPRHistoryFromWorkouts();
            const statsContainer = document.getElementById('stats-container');
            let global1RMs = safeParse('global1RMs', {});
            let actualBests = safeParse('actualBests', {});

            // --- AUTO-MIGRATION ALGORITHM ---
            // Collapses any legacy "Bench" or "Bench Press (Barbell)" into "Bench Press"
            let dataChanged = false;
            ['global1RMs', 'actualBests'].forEach(storeKey => {
                let store = storeKey === 'global1RMs' ? global1RMs : actualBests;
                Object.keys(store).forEach(key => {
                    const normKey = normalizeExName(key);
                    if (key !== normKey) {
                        if (storeKey === 'global1RMs') {
                            store[normKey] = Math.max(store[normKey] || 0, store[key]);
                        } else {
                            if (!store[normKey] || store[key].weight > store[normKey].weight || (store[key].weight === store[normKey].weight && store[key].reps > store[normKey].reps)) {
                                store[normKey] = store[key];
                            }
                        }
                        delete store[key];
                        dataChanged = true;
                    }
                });
            });
            if (dataChanged) {
                localStorage.setItem('global1RMs', JSON.stringify(global1RMs));
                localStorage.setItem('actualBests', JSON.stringify(actualBests));
            }
            // --------------------------------

            // Defaults
            if (!global1RMs['Squat']) global1RMs['Squat'] = 0;
            if (!global1RMs['Bench Press']) global1RMs['Bench Press'] = 0;
            if (!global1RMs['Deadlift']) global1RMs['Deadlift'] = 0;

            const savedBw = localStorage.getItem('userBodyweight') || '';
            const savedGender = localStorage.getItem('userGender') || 'M';

            // 1. SBD Total Math (always computed live from current 1RMs)
            const sbdTotal = (global1RMs['Squat'] || 0) + (global1RMs['Bench Press'] || 0) + (global1RMs['Deadlift'] || 0);
            
            let ipfScore = 0;
            if (savedBw && typeof calculateIPF === 'function') {
                ipfScore = calculateIPF(parseFloat(savedBw), sbdTotal, savedGender);
            } else if (savedBw && window.calculateIPF) {
                ipfScore = window.calculateIPF(parseFloat(savedBw), sbdTotal, savedGender);
            }

            const level = ipfLevel(ipfScore);
            const squat1RM  = global1RMs['Squat']       || 0;
            const bench1RM  = global1RMs['Bench Press'] || 0;
            const dead1RM   = global1RMs['Deadlift']    || 0;
            const currentUnit = getUnit();

            const lift = (label, v) => `<div class="vault-lift"><span>${label}</span><strong>${v > 0 ? kgDisp(v) : '--'}</strong></div>`;
            let html = `
            <section class="vault-board" aria-label="Your total">
                <div class="vault-total-row">
                    <div class="vault-total">
                        <span class="vault-total-label">Total</span>
                        <span class="vault-total-val">${sbdTotal > 0 ? kgDisp(sbdTotal) : '--'}<small> ${unitSuffix()}</small></span>
                    </div>
                    <div class="vault-points">
                        <strong>${ipfScore > 0 ? ipfScore : '--'}</strong>
                        <span>GL points</span>
                        <span class="vault-level" style="color:${level.color};">${level.label}</span>
                    </div>
                </div>
                <div class="vault-lifts">${lift('Squat', squat1RM)}${lift('Bench', bench1RM)}${lift('Deadlift', dead1RM)}</div>
                <p class="vault-board-note">From your reference 1RMs below.${savedBw ? '' : ' Add your bodyweight to get GL points.'}</p>
            </section>
            <div class="vault-bw-row">
                <label class="vault-bw">Bodyweight
                    <input type="number" class="input-box" value="${entryFromKg(savedBw)}" placeholder="--" onchange="updateBodyweight(this.value)" inputmode="decimal" aria-label="Bodyweight in ${unitSuffix()}">
                    <span>kg</span>
                </label>
                <select class="input-box vault-sex" onchange="updateGender(this.value)" aria-label="Category for GL points">
                    <option value="M" ${savedGender === 'M' ? 'selected' : ''}>Men</option>
                    <option value="F" ${savedGender === 'F' ? 'selected' : ''}>Women</option>
                </select>
            </div>`;

            // ── Bodyweight history mini-chart ─────────────────────────────────
            const bwHist = safeParse('bwHistory', []).slice(-15).sort((a,b) => a.ts - b.ts);
            if (bwHist.length >= 2) {
                const bwVals = bwHist.map(e => currentUnit === 'lbs' ? e.w * 2.2046 : e.w);
                const bwMin = Math.min(...bwVals), bwMax = Math.max(...bwVals);
                const bwRange = bwMax - bwMin || 5;
                const cw = 320, ch = 60, pad = 10;
                const bwPts = bwVals.map((v, i) => {
                    const x = (i / (bwVals.length - 1)) * (cw - pad*2) + pad;
                    const y = ch - pad - ((v - bwMin) / bwRange) * (ch - pad*2);
                    return `${x},${y}`;
                }).join(' ');
                const fillPts = bwVals.map((v, i) => {
                    const x = (i / (bwVals.length - 1)) * (cw - pad*2) + pad;
                    const y = ch - pad - ((v - bwMin) / bwRange) * (ch - pad*2);
                    return `${x},${y}`;
                });
                fillPts.push(`${(cw-pad)},${ch-pad}`, `${pad},${ch-pad}`);
                html += `<div class="bw-chart-card">
                    <div class="bw-chart-head">
                        <span>Bodyweight, last ${bwHist.length} entries</span>
                        <strong>${parseFloat(bwVals[bwVals.length-1].toFixed(1))}<small> ${currentUnit}</small></strong>
                    </div>
                    <svg width="100%" viewBox="0 0 ${cw} ${ch}" style="overflow:visible;">
                        <defs><linearGradient id="bwFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stop-color="var(--teal)" stop-opacity="0.3"/>
                            <stop offset="100%" stop-color="var(--teal)" stop-opacity="0"/>
                        </linearGradient></defs>
                        <polygon points="${fillPts.join(' ')}" fill="url(#bwFill)"/>
                        <polyline points="${bwPts}" fill="none" stroke="var(--teal)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="chart-line"/>
                    </svg>
                </div>`;
            }

            // Reference 1RMs are inputs, so they come after the results they produce.
            let baselinesHtml = `<h2 class="vault-section">Reference 1RMs</h2>
                <p class="vault-section-sub">These drive the weights your programs suggest. Change one and percentage and training-max lifts follow it. Swipe a row to remove it.</p>`;

            // 2. Sort Baselines
            const all1RMKeys = Object.keys(global1RMs);
            const exactSBD = ['Squat', 'Bench Press', 'Deadlift'];
            let sorted1RMs = exactSBD.filter(k => all1RMKeys.includes(k));
            const other1RMs = all1RMKeys.filter(k => !exactSBD.includes(k)).sort();
            sorted1RMs = [...sorted1RMs, ...other1RMs];

            sorted1RMs.forEach(ex => {
                const safeExJS = escapeHtml(JSON.stringify(ex));
                const safeExHTML = escapeHtml(ex);
                baselinesHtml += `
                <div class="swipe-wrapper stat-swipe">
                    <div class="swipe-delete-bg" style="right: 15px;">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                    </div>
                    <div class="stat-card stat-swipable" style="padding: 12px 18px; margin-bottom: 0;" data-exname="${safeExHTML}">
                        <span class="stat-name" style="flex: 1; padding-right: 15px; word-break: break-word; line-height: 1.3;">${safeExHTML}</span>
                        <div style="display: flex; align-items: center; gap: 8px; flex-shrink: 0;">
                            <input type="number" class="input-box vault-1rm-input" aria-label="${safeExHTML} reference 1RM in ${unitSuffix()}" style="width: 84px;" value="${global1RMs[ex] > 0 ? (isLbs() ? global1RMs[ex] * LB_PER_KG : global1RMs[ex]).toFixed(1) : ''}" placeholder="--" onchange="updateManual1RM(${safeExJS}, kgFromEntry(this.value))" inputmode="decimal">
                            <span style="color: var(--text-muted); font-size: 14px; font-weight: 600;">kg</span>
                        </div>
                    </div>
                </div>`;
            });

            html += `<h2 class="vault-section">Best lifts</h2>
                <p class="vault-section-sub">Your heaviest logged sets. Tap one for its history.</p>`;

            // 3. Sort Bests
            const allBestKeys = Object.keys(actualBests);
            let sbdKeysBest = exactSBD.filter(k => allBestKeys.includes(k));
            const otherKeysBest = allBestKeys.filter(k => !exactSBD.includes(k)).sort();
            const bestKeys = [...sbdKeysBest, ...otherKeysBest];

            if (bestKeys.length === 0) {
                html += `<div style="display:flex;flex-direction:column;align-items:center;gap:10px;padding:24px 0;color:var(--text-muted);">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>
                    <span style="font-size:13px;">No sets logged yet. Your best lifts show up here after your first workout.</span>
                </div>`;
            } else {
                // SBD achievement cards (3-column row)
                const sbdPresent = exactSBD.filter(k => allBestKeys.includes(k));
                if (sbdPresent.length > 0) {
                    html += '<div class="pr-sbd-row">';
                    sbdPresent.forEach(ex => {
                        const b = actualBests[ex];
                        const safeExHTML = escapeHtml(ex);
                        const safeExJS = escapeHtml(JSON.stringify(ex));
                        html += `<div class="swipe-wrapper sbd-swipe">
                            <div class="swipe-delete-bg" style="right:8px;">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                            </div>
                            <div class="pr-sbd-card stat-swipable" data-exname="${safeExHTML}" onclick="window.togglePRTimeline(${safeExJS})">
                                <div class="pr-sbd-lift">${ex === 'Bench Press' ? 'Bench' : ex}</div>
                                <div class="pr-sbd-weight">${kgDisp(b.weight)}<span class="pr-sbd-unit"> ${unitSuffix()}</span></div>
                                <div class="pr-sbd-detail">× ${b.reps} rep${b.reps > 1 ? 's' : ''}</div>
                                <div class="pr-sbd-date">${b.date ? fmtShortDate(b.date) : ''}</div>
                            </div>
                        </div>`;
                    });
                    html += '</div>';
                    // PR timelines (hidden, one per SBD lift)
                    sbdPresent.forEach(ex => {
                        const tlId = 'prtl-' + encodeURIComponent(ex);
                        html += `<div class="pr-timeline" id="${tlId}" style="display:none;margin-bottom:10px;"></div>`;
                    });
                }

                // Non-SBD rows with date
                const nonSBD = otherKeysBest.filter(k => allBestKeys.includes(k));
                nonSBD.forEach(ex => {
                    const b = actualBests[ex];
                    const safeExHTML = escapeHtml(ex);
                    const safeExJS = escapeHtml(JSON.stringify(ex));
                    const tlId = 'prtl-' + encodeURIComponent(ex);
                    html += `
                    <div class="swipe-wrapper stat-swipe">
                        <div class="swipe-delete-bg" style="right:15px;">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                        </div>
                        <div class="stat-card stat-swipable" style="padding:14px 18px;margin-bottom:0;flex-direction:column;align-items:stretch;gap:6px;cursor:pointer;" data-exname="${safeExHTML}" onclick="window.togglePRTimeline(${safeExJS})">
                            <div style="display:flex;justify-content:space-between;align-items:center;">
                                <span class="stat-name" style="flex:1;padding-right:10px;word-break:break-word;line-height:1.3;">${safeExHTML}</span>
                                <span class="stat-value">${b.weight > 0 ? `${kgDisp(b.weight)}<small> ${unitSuffix()}</small>` : '<small>Bodyweight</small>'} <span class="stat-reps">× ${b.reps}</span></span>
                            </div>
                            <div class="pr-timeline" id="${tlId}" style="display:none;"></div>
                        </div>
                    </div>`;
                });
            }

            // Video analysis follows the full best-lifts list, before the reference 1RMs.
            if (typeof renderVideoVault === 'function') html += renderVideoVault();

            // Reset privacy lock every time the vault is opened
            window.physiquePrivacy = true;

            html += baselinesHtml;
            html += `<h2 class="vault-section">Muscle volume</h2>`;
            html += buildMuscleRadarChart();

            // Physique Tracking UI
            html += `<div class="vault-section-row">
                <h2 class="vault-section">Progress photos</h2>
                <button id="privacy-toggle-btn" class="settings-chip" onclick="togglePhysiquePrivacy()">Show</button>
            </div>`;
            html += '<p class="vault-section-sub">Stored only on this phone. They never leave your device.</p>';
            html += `
            <div id="physique-gallery" class="privacy-hidden" style="margin-bottom: 15px; min-height: 100px; display: flex; align-items: center; justify-content: center;">
                <div style="color: var(--text-muted); font-style: italic; font-size: 13px;">Loading gallery...</div>
            </div>
            <label class="action-btn" style="background: var(--input-bg); color: var(--text-main); border: 1px dashed var(--border); display: block; text-align: center; cursor: pointer; padding: 15px; font-size: 14px;">
                Add a progress photo
                <input type="file" accept="image/*" style="display:none;" onchange="handlePictureUpload(event)">
            </label>`;

            statsContainer.innerHTML = html;
            
            if (typeof setupStatsSwipe === 'function') setupStatsSwipe();
            if (typeof renderPhysiqueGallery === 'function') renderPhysiqueGallery();
        }

        async function exportData() {
            // Full backup: everything collectBackup knows about, including progress pictures
            const backup = await collectBackup(true);
            const jsonString = JSON.stringify(backup, null, 2);
            const fileName = `gomu_trainer_backup_${new Date().toISOString().split('T')[0]}.json`;

            try {
                // Try to trigger the Android Share menu (great for saving to Google Drive)
                if (navigator.share) {
                    const file = new File([jsonString], fileName, { type: 'text/plain' });
                    
                    if (navigator.canShare && navigator.canShare({ files: [file] })) {
                        await navigator.share({
                            files: [file],
                            title: 'Gomu Trainer Backup'
                        });
                        return; // Success! Exit before the direct download triggers.
                    }
                }
            } catch (err) {
                // If you manually close the Share menu, stop the function.
                if (err.name === 'AbortError') return; 
            }

            // Standard Android Direct Download
            const blob = new Blob([jsonString], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const downloadAnchorNode = document.createElement('a');
            downloadAnchorNode.href = url;
            downloadAnchorNode.download = fileName;
            document.body.appendChild(downloadAnchorNode); 
            downloadAnchorNode.click();
            document.body.removeChild(downloadAnchorNode);
            URL.revokeObjectURL(url);

            // Alert the user so it doesn't happen silently
            showNotice('Backup saved', "Check your device's Downloads folder.");
        }

        function importData(event) {
            const file = event.target.files[0];
            if (!file) return;
            
            const reader = new FileReader();
            reader.onload = async function(e) {
                try {
                    const data = JSON.parse(e.target.result);
                    await applyBackup(data); // restores every field present; history merged by id
                    await showNotice('Backup imported', 'The app will reload now.', 'Reload');
                    location.reload();
                } catch(err) {
                    showNotice('Import failed', 'This is not a valid backup file.' + (err && err.message ? ' ' + err.message : ''));
                }
            };
            reader.readAsText(file);
        }

        window.openWarmupGenerator = function(exId, exName, isMain, scheme) {
            const firstLoadInput = document.querySelector(`input[id$="_load"][data-exid="${exId}"]`);
            // No load input exists for a time-based exercise, or for one whose every
            // block has been swipe-deleted. This used to throw on .value.
            if (!firstLoadInput) {
                showNotice('Nothing to warm up for', 'This exercise has no weighted sets.');
                return;
            }
            const targetWeight = loadFieldKg(firstLoadInput);

            const setRow = firstLoadInput.closest('.set-row');
            const firstRepsInput = setRow ? setRow.querySelector('input[id$="_reps"]') : null;
            const targetReps = firstRepsInput && firstRepsInput.value ? parseFloat(firstRepsInput.value) : 5;
            
            if (!targetWeight || targetWeight <= 0) {
                showNotice('Working weight needed', 'Enter the load of the first working set, then open the warm-up.');
                return;
            }
            
            if (!scheme) scheme = isMain ? 5 : 2;

            document.getElementById('warmup-title').innerText = `${exName} Warm-up`;
            
            let html = `
                <div style="display: flex; gap: 8px; justify-content: center; margin-bottom: 15px;">
                    <button class="pill ${scheme === 5 ? 'active' : ''}" onclick="openWarmupGenerator('${exId}', '${escapeJsAttr(exName)}', ${isMain}, 5)" style="flex: 1; justify-content: center;">5 Sets</button>
                    <button class="pill ${scheme === 3 ? 'active' : ''}" onclick="openWarmupGenerator('${exId}', '${escapeJsAttr(exName)}', ${isMain}, 3)" style="flex: 1; justify-content: center;">3 Sets</button>
                    <button class="pill ${scheme === 2 ? 'active' : ''}" onclick="openWarmupGenerator('${exId}', '${escapeJsAttr(exName)}', ${isMain}, 2)" style="flex: 1; justify-content: center;">2 Sets</button>
                </div>
                <table class="warmup-table" style="margin-bottom: 20px; text-align: center; width: 100%; border-collapse: collapse;">
                    <tr>
                        <th style="padding-bottom: 10px; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Set</th>
                        <th style="padding-bottom: 10px; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Load</th>
                        <th style="padding-bottom: 10px; color: var(--text-muted); font-size: 11px; text-transform: uppercase;">Reps</th>
                    </tr>
            `;
            
            let sets = [];
            const roundToPlate = (w) => roundForEquipment(w, exName);
            // First warm-up set is the empty bar, or the empty machine / landmine bar.
            const warmCfg = plateLoading(exName);
            const onMachine = !!warmCfg && warmCfg.mode !== 'bb';
            const barKg = onMachine ? getEquipmentBaseKg(exName) : barbellKg();
            const barLabel = onMachine ? 'Empty' : 'Bar';

            const wReps1 = targetReps >= 8 ? 4 : 1;
            const wReps2 = targetReps >= 8 ? 5 : 2;
            const wReps3 = targetReps >= 8 ? 6 : 3;

            if (scheme === 5) {
                sets = [
                    { label: barKg > 0 && targetWeight > barKg ? barLabel : "Light", load: barKg > 0 && targetWeight > barKg ? barKg : roundToPlate(targetWeight*0.3), reps: Math.max(10, targetReps) },
                    { load: roundToPlate(targetWeight * 0.4), reps: Math.max(5, wReps3) },
                    { load: roundToPlate(targetWeight * 0.6), reps: wReps3 },
                    { load: roundToPlate(targetWeight * 0.75), reps: wReps2 },
                    { load: roundToPlate(targetWeight * 0.85), reps: wReps1 }
                ];
            } else if (scheme === 3) {
                sets = [
                    { label: barKg > 0 && targetWeight > barKg ? barLabel : "Light", load: barKg > 0 && targetWeight > barKg ? barKg : roundToPlate(targetWeight*0.4), reps: Math.max(8, wReps3 + 2) },
                    { load: roundToPlate(targetWeight * 0.6), reps: wReps3 },
                    { load: roundToPlate(targetWeight * 0.8), reps: wReps1 }
                ];
            } else {
                sets = [
                    { load: roundToPlate(targetWeight * 0.5), reps: Math.max(6, targetReps - 2) },
                    { load: roundToPlate(targetWeight * 0.75), reps: Math.max(3, wReps1 + 1) }
                ];
            }

            // Beautiful Plate Badge Generator
            const getPlateBadges = (weight) => {
                const eqMode = typeof getEquipmentMode === 'function' ? getEquipmentMode(exName) : 'bb';

                // For 2DB: show per-dumbbell weight with a dumbbell icon
                if (eqMode === '2db') {
                    const perDb = kgDisp(weight / 2);
                    return `<div style="display: flex; align-items: center; justify-content: center; gap: 4px; margin-top: 4px;">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="9" width="3" height="6" rx="1"/><rect x="19" y="9" width="3" height="6" rx="1"/><rect x="5" y="7" width="3" height="10" rx="1"/><rect x="16" y="7" width="3" height="10" rx="1"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
                        <span style="font-size: 10px; color: var(--text-muted); font-weight: 800;">${perDb} ${unitSuffix()} each</span>
                    </div>`;
                }

                // Plate-loaded (barbell, machine, landmine): plates for one loaded side.
                const cfg = typeof plateLoading === 'function' ? plateLoading(exName) : null;
                if (!cfg) return '';

                // Bar and plates are in the lifter's unit; the warm-up loads are kg.
                const shown = isLbs() ? Math.round(weight * LB_PER_KG * 10) / 10 : weight;
                if (shown <= cfg.base) return `<div style="font-size: 9px; color: var(--text-muted); font-weight: 700; margin-top: 3px;">${cfg.mode === 'bb' ? 'Empty Bar' : 'No plates'}</div>`;
                const { plates, rest } = plateBreakdown(shown, cfg);
                let perSide = rest;

                if (plates.length === 0) return '';

                let badges = `<div style="display: flex; gap: 3px; align-items: center; justify-content: center; margin-top: 4px;">`;
                plates.forEach(p => {
                    badges += `<div style="background: ${p.c}; color: ${p.t}; font-size: 8px; font-weight: 800; padding: 2px 4px; border-radius: 3px; line-height: 1; border: 1px solid rgba(0,0,0,0.3); box-shadow: 0 1px 2px rgba(0,0,0,0.2);">${p.w}</div>`;
                });
                if (perSide > 0.01) {
                    badges += `<div style="font-size: 9px; color: var(--text-muted); font-weight: 700; margin-left: 2px;">+${parseFloat(perSide.toFixed(2))}</div>`;
                }
                badges += `</div>`;
                return badges;
            };

            sets.forEach((s, i) => {
                let displayLoad = s.label || `${kgDisp(Math.max(0, s.load))} ${unitSuffix()}`;
                let badges = s.label ? '' : getPlateBadges(s.load);
                html += `
                <tr style="border-top: 1px solid rgba(var(--tint-rgb),0.05);">
                    <td style="padding: 10px 0; font-size: 14px; font-weight: 600;">${i + 1}</td>
                    <td style="padding: 10px 0;">
                        <div style="color: var(--accent); font-weight: 800; font-size: 16px;">${displayLoad}</div>
                        ${badges}
                    </td>
                    <td style="padding: 10px 0; font-size: 15px; font-weight: 700;">${s.reps}</td>
                </tr>`;
            });
            
            // Work Set Target row
            let workBadges = getPlateBadges(targetWeight);
            html += `
                <tr style="border-top: 1px dashed var(--accent); background: rgba(var(--accent-rgb), 0.05);">
                    <td style="padding: 12px 0; font-size: 12px; font-weight: 800; color: var(--accent);">WORK</td>
                    <td style="padding: 12px 0;">
                        <div style="color:var(--text-main); font-weight: 900; font-size: 16px;">${kgDisp(targetWeight)} ${unitSuffix()}</div>
                        ${workBadges}
                    </td>
                    <td style="padding: 12px 0; font-size: 15px; font-weight: 700;">${targetReps}</td>
                </tr>
            </table>`;
            
            html += `
                <div style="display: flex; gap: 10px; justify-content: flex-end;">
                    <button class="action-btn" style="background: var(--input-bg); color: var(--text-main); margin: 0; padding: 10px 16px; font-size: 14px; width: auto;" onclick="document.getElementById('warmup-modal').style.display = 'none'">Close</button>
                    <button class="action-btn btn-start" style="margin: 0; padding: 10px 24px; font-size: 14px; width: auto;" onclick="completeWarmup()">Done</button>
                </div>
            `;
            
            document.getElementById('warmup-modal-content').innerHTML = html;
            document.getElementById('warmup-modal').style.display = 'flex';
        };

        window.completeWarmup = function() {
            document.getElementById('warmup-modal').style.display = 'none';
            startTimer(120); // Starts the 2 minute rest
        };

        window.closeWarmupModal = function(e) {
            if (e.target.id === 'warmup-modal') e.target.style.display = 'none';
        };
        // --- RPE PICKER ---
        // RPE is one of nine values, so the field opens a strip of chips instead of the
        // keyboard (RPE inputs carry inputmode="none"). "Type" hands the field back to
        // the keyboard for anything unusual. There is one picker for the whole app,
        // re-anchored to whichever RPE field was tapped.
        const RPE_CHIPS = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
        let rpePickerFor = null;
        function closeRpePicker() {
            const el = document.getElementById('rpe-picker');
            if (el) el.hidden = true;
            rpePickerFor = null;
        }
        function openRpePicker(input) {
            let el = document.getElementById('rpe-picker');
            if (!el) {
                el = document.createElement('div');
                el.id = 'rpe-picker';
                el.setAttribute('role', 'group');
                el.setAttribute('aria-label', 'Pick an RPE');
                el.setAttribute('data-no-tab-swipe', '');
                document.body.appendChild(el);
                // Keep focus on the field while a chip is pressed.
                el.addEventListener('pointerdown', e => e.preventDefault());
                el.addEventListener('click', e => {
                    const btn = e.target.closest('button');
                    const target = rpePickerFor;
                    if (!btn || !target) return;
                    if (btn.dataset.rpe === 'type') {
                        target.setAttribute('inputmode', 'decimal');
                        closeRpePicker();
                        target.blur();
                        target.focus();
                        return;
                    }
                    target.value = btn.dataset.rpe; // '' clears the field
                    target.dispatchEvent(new Event('input', { bubbles: true }));
                    closeRpePicker();
                    target.blur();
                });
            }
            const current = parseFloat(input.value);
            el.innerHTML = RPE_CHIPS.map(v => `<button type="button" data-rpe="${v}"${v === current ? ' class="on" aria-pressed="true"' : ''}>${v}</button>`).join('')
                + '<button type="button" data-rpe="" class="quiet">Clear</button><button type="button" data-rpe="type" class="quiet">Type</button>';
            el.hidden = false;
            rpePickerFor = input;
            // Under the field when there is room above the nav, otherwise over it.
            const r = input.getBoundingClientRect(), h = el.offsetHeight, w = el.offsetWidth;
            const below = r.bottom + 8 + h < window.innerHeight - 90;
            el.style.top = Math.round(below ? r.bottom + 8 : r.top - h - 8) + 'px';
            el.style.left = Math.round(Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2))) + 'px';
        }
        document.addEventListener('focusin', e => {
            const t = e.target;
            if (t && t.matches && t.matches('.input-rpe') && !t.disabled && t.getAttribute('inputmode') === 'none') openRpePicker(t);
        });
        document.addEventListener('focusout', e => {
            const t = e.target;
            // A field handed to the keyboard by "Type" goes back to chips afterwards.
            if (t && t.matches && t.matches('.input-rpe') && t.getAttribute('inputmode') === 'decimal') t.setAttribute('inputmode', 'none');
        });
        document.addEventListener('pointerdown', e => {
            if (!rpePickerFor) return;
            if (e.target === rpePickerFor || (e.target.closest && e.target.closest('#rpe-picker'))) return;
            closeRpePicker();
        }, true);
        window.addEventListener('scroll', closeRpePicker, { passive: true });

        window.colorizeRpe = function(input) {
            input.style.color = '';
        };
        // --- E1RM TREND INDICATOR ---
        // Compares best e1RM across recent sessions to detect adaptation or fatigue
        function getRpeDrift(exName) {
            const history = safeParse('workoutHistory', []);
            // Drift compares like with like, so sub-5 RPEs are pinned to the table floor.
            const calcE1RM = (load, reps, rpe) => {
                let r = parseFloat(rpe);
                if (isNaN(r) || r < 5) r = Math.max(5, isNaN(r) ? 10 : r);
                return rtsE1RM(load, reps, Math.min(10, r));
            };

            // Collect best e1RM per session, most-recent first (up to 6 sessions).
            // Canonical-name match so data logged under aliases in other programs counts.
            const driftTarget = normalizeExName(exName);
            let sessions = [];
            for (const log of history) {
                if (!log.details) continue;
                const matches = log.details.filter(e => normalizeExName(e.name) === driftTarget);
                const allSets = matches.flatMap(m => m.sets || []);
                if (allSets.length === 0) continue;
                const best = Math.max(...allSets.map(s => calcE1RM(s.load, s.reps, s.rpe)));
                if (best > 0) sessions.push(best);
                if (sessions.length >= 6) break;
            }
            if (sessions.length < 2) return null;

            // Compare average e1RM of recent half vs older half
            const mid = Math.ceil(sessions.length / 2);
            const recentAvg = sessions.slice(0, mid).reduce((a, b) => a + b, 0) / mid;
            const olderAvg = sessions.slice(mid).reduce((a, b) => a + b, 0) / (sessions.length - mid);
            const pct = (recentAvg - olderAvg) / olderAvg * 100;

            // Threshold: ±2% e1RM change is meaningful
            if (pct >= 2) return { dir: 'up', label: 'Adapting', delta: pct };
            if (pct <= -2) return { dir: 'down', label: 'Fatiguing', delta: pct };
            return { dir: 'stable', label: 'Stable', delta: pct };
        }

        // Program rows that are text, not lifts ("Rest Day", "Information"). The WHOLE
        // name has to be one of these: a substring test used to strip the swap, warm-up
        // and 1RM controls from any exercise with "rest", "info" or "note" in its name.
        function isNonExerciseName(name) {
            return /^\s*(rest(\s+day)?|info(rmation)?|notes?)\s*$/i.test(String(name || ''));
        }

        // "Last time" for a lift: the sets of the most recent logged session that had
        // it (canonical name, so aliases in other programs count). Target sets the engine
        // added are left out, so set N lines up with set N of the prescription.
        function lastSessionSets(exName) {
            const canon = normalizeExName(exName);
            for (const log of workoutHistoryCache) {
                const hit = (log.details || []).find(d => normalizeExName(d.name) === canon && Array.isArray(d.sets) && d.sets.length);
                if (hit) return { id: log.id, sets: hit.sets.filter(s => !s.isTargetSet) };
            }
            return null;
        }
        // "95 kg × 5 @ 7" when the sets matched, "95 kg × 5, 5, 4" when only the reps
        // moved, "100 × 5, 95 × 5 kg" when the load did.
        function formatLastTime(sets) {
            const u = unitSuffix();
            const loads = sets.map(s => Number(s.load) || 0), reps = sets.map(s => Number(s.reps) || 0);
            const rpes = sets.map(s => parseFloat(s.rpe)).filter(v => isFinite(v));
            const same = arr => arr.every(v => v === arr[0]);
            const rpeTxt = rpes.length !== sets.length ? '' : same(rpes) ? ` @ ${rpes[0]}` : ` @ ${Math.min(...rpes)} to ${Math.max(...rpes)}`;
            if (same(loads)) {
                const repTxt = same(reps) ? reps[0] : reps.join(', ');
                return (loads[0] !== 0 ? `${kgDisp(loads[0])} ${u} × ${repTxt}` : `${repTxt} reps`) + rpeTxt;
            }
            return sets.map((s, i) => `${kgDisp(loads[i])} × ${reps[i]}`).join(', ') + ` ${u}`;
        }

        function renderWorkout() {
            const container = document.getElementById('workout-container');
            if (!container) return;
            closeRpePicker(); // its field is about to be replaced
            container.innerHTML = '';
            if (!currentProgram || !db[currentProgram]) {
                container.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">No program selected.</div>';
                return;
            }
            renderWarmupList();
            
            document.getElementById('workout-program-title').innerText = db[currentProgram]?.name || "Workout";
            
            // 1. Define all our states FIRST so the app doesn't crash
            const currentKey = getWorkoutKey();
            const isCompleted = completedDays[currentKey];
            const isActive = activeWorkout && activeWorkout.key === currentKey;
            const isPreview = !isCompleted && !isActive;

            // 2. DECLARED ONLY ONCE: Check if it is a Custom Program
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');

            // 3. Hide Program Management tab for Custom Workouts
            const pmCard = document.getElementById('program-management-card');
            if (pmCard) {
                pmCard.style.display = isCustomProgram ? 'none' : 'block';
            }

            // 4. Hide Week spine / Day tabs for Custom Workouts
            document.querySelectorAll('.pill-scroll-container, .spine-wrap').forEach(pContainer => {
                pContainer.style.display = isCustomProgram ? 'none' : 'block';
            });

            // 5. Handle Empty states & On-the-Fly modifications safely
            let exercises = getActiveExercises(currentProgram, selectedWeek, selectedDay, currentKey);
            const activeCount = exercises.filter(ex => !ex.isDeleted).length;
            
            if (activeCount === 0 && !isCustomProgram) {
                container.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">Rest Day / No Data Available</div>';
                return;
            }

            let topActionUI = '';
            let bottomActionUI = '';

            if (isCompleted) {
                if (isCustomProgram) {
                    topActionUI = `
                        <div class="status-header" style="flex-direction: column; gap: 15px;">
                            <span style="color:#22c55e; font-weight:800; font-size: 15px;">✅ Workout Completed</span>
                            <button class="action-btn" style="background: var(--teal-fill); color: var(--on-teal); margin: 0; padding: 12px;" onclick="restartCustomWorkout()">▶ Run Template Again</button>
                        </div>`;
                } else {
                    topActionUI = `
                        <div class="status-header">
                            <span style="color:#22c55e; font-weight:800; font-size: 15px;">✅ Workout Completed</span>
                        </div>`;
                }
            } else if (isActive) {
            bottomActionUI = `
            <div class="finish-hint"><span>Swipe left to cancel the session</span><span>Slide right to finish</span></div>
            <div class="swipe-wrapper" id="stop-swipe-wrapper" style="margin-bottom: 60px; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.3); background: var(--danger);">
                <div class="swipe-delete-bg" style="right: 25px; opacity: 1; flex-direction: row; gap: 6px;">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    <span style="font-size: 13px; font-weight: 800; letter-spacing: 1px; margin-top: 0;">CANCEL</span>
                </div>
                <div class="slider-container" id="finish-slider" style="margin: 0; width: 100%; position: relative; z-index: 2; transition: transform 0.2s cubic-bezier(0.25, 0.8, 0.25, 1); touch-action: pan-y;">
                    <div class="slider-track" id="slider-track"></div>
                    <div class="slider-thumb" id="slider-thumb">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="13 17 18 12 13 7"></polyline><polyline points="6 17 11 12 6 7"></polyline></svg>
                    </div>
                    <div class="slider-text" style="width: calc(100% - 64px); left: 64px; font-size: 14px;">Slide to rack it</div>
                </div>
            </div>`;
            } else {
                topActionUI = `<button class="action-btn btn-start" onclick="toggleWorkoutState('start')">Start workout</button>`;
            }

            let html = topActionUI + `<div class="${(isPreview || isCompleted) ? 'preview-mode' : ''}">`;

            const savedSession = safeParse(currentKey, {});
            const lastUsedWeights = safeParse('lastUsedWeights', {});

            // --- REORDER ENGINE ---
            let displayExercises = exercises.map((ex, origIdx) => ({ ...ex, origIdx }));
            if (savedSession.customOrder) {
                let orderMap = new Map();
                savedSession.customOrder.forEach((origIdx, pos) => orderMap.set(origIdx, pos));
                displayExercises.sort((a, b) => {
                    let posA = orderMap.has(a.origIdx) ? orderMap.get(a.origIdx) : 999 + a.origIdx;
                    let posB = orderMap.has(b.origIdx) ? orderMap.get(b.origIdx) : 999 + b.origIdx;
                    return posA - posB;
                });
            }

            displayExercises.forEach((ex, displayIndex) => {
                const exIndex = ex.origIdx; // CRITICAL: Preserves data bindings!
                if (ex.isDeleted) return; 
                
                const exId = `ex-${exIndex}`;
                const isMain = ex.type === 'main';
                const nameLower = ex.name.toLowerCase();
                const isMyo = ex._mode === 'myo' || (ex.notes ? ex.notes.toLowerCase().includes('myo') : false);
                const isDrop = ex._mode === 'dropset';
                const isSupersetNext = ex.supersetNext && displayIndex < displayExercises.length - 1;
                
                let logoSvg = '';
                if (nameLower.includes('squat')) {
                    logoSvg = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><rect x="2" y="5" width="2" height="4"/><rect x="20" y="5" width="2" height="4"/><circle cx="15" cy="4" r="1.5"/><path d="M14 7l-3 6"/><path d="M11 13h5"/><path d="M16 13l-2 7"/><path d="M14 20h2"/></svg>`;
                } else if (nameLower.includes('bench')) {
                    logoSvg = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 15h18"/><path d="M6 15v4"/><path d="M18 15v4"/><path d="M4 9h16"/><rect x="2" y="7" width="2" height="4"/><rect x="20" y="7" width="2" height="4"/><path d="M12 15v-4"/><path d="M10 11l-2 -3"/><path d="M14 11l2 -3"/></svg>`;
                } else if (nameLower.includes('deadlift')) {
                    logoSvg = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18h16"/><rect x="2" y="16" width="2" height="4"/><rect x="20" y="16" width="2" height="4"/><path d="M12 18v-6"/><path d="M9 10h6"/><path d="M10 12l-2 -4"/><path d="M14 12l2 -4"/></svg>`;
                } else if (isMain) {
                    logoSvg = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16"/><rect x="2" y="10" width="2" height="4"/><rect x="20" y="10" width="2" height="4"/></svg>`;
                } else {
                    logoSvg = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5h11v11h-11z" transform="rotate(45 12 12)"/><path d="M8 8l8 8"/><path d="M3 3l3 3"/><path d="M18 18l3 3"/></svg>`;
                }

                const resolved1RM = getResolved1RM(ex.name);
                const percentageTrainingMax = getPercentageTrainingMax(ex);
                // Reps-only bodyweight work (Nordic curls): no load, e1RM, 1RM line or equipment chips.
                const bwOnly = !!ex.bodyweightOnly;
                // BW mode (pull-ups, dips): the load field is added weight, blank = bodyweight alone.
                const bwAdded = !bwOnly && getEquipmentMode(ex.name) === 'bw';
                const historical1RM = percentageTrainingMax !== null
                    ? (percentageTrainingMax > 0 ? `Training max: ${kgDisp(percentageTrainingMax)} ${unitSuffix()}` : 'Training max -- (set reference 1RM in Stats)')
                    : (resolved1RM > 0 ? `Ref 1RM: ${kgDisp(resolved1RM)} ${unitSuffix()}` : '1RM --');

                // RPE Drift indicator
                let driftHtml = '';
                const drift = getRpeDrift(ex.name);
                if (drift) {
                    const arrow = drift.dir === 'up' ? '↑' : drift.dir === 'down' ? '↓' : '—';
                    const color = drift.dir === 'up' ? 'var(--teal)' : drift.dir === 'down' ? 'var(--danger)' : 'var(--text-muted)';
                    const delta = Math.abs(drift.delta).toFixed(1) + '%';
                    driftHtml = `<span style="margin-left:auto; font-size:11px; font-weight:800; color:${color}; display:inline-flex; align-items:center; gap:3px; letter-spacing:0.5px;">${arrow} ${drift.label} <span style="opacity:0.7; font-weight:600;">(${delta})</span></span>`;
                }

                const liftClass = isMain ? 'main-lift' : 'acc-lift';
                
                const warmupColor = isMain ? 'var(--accent)' : 'var(--teal)';
                const warmupSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`;
                const timerSvg = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"></circle><polyline points="12 9 12 13 14 15"></polyline><line x1="12" y1="2" x2="12" y2="4"></line><line x1="9" y1="2" x2="15" y2="2"></line></svg>`;

                const isNonExercise = isNonExerciseName(ex.name);
                const techniqueLift = !isNonExercise && typeof getTechniqueLift === 'function' ? getTechniqueLift(ex.name) : null;
                const videoUnavailable = isCompleted ? 'Open an unfinished workout to analyze and save a set video.'
                    : isMyo || isDrop ? 'Video analysis supports standard sets. Turn off MYO or DROP to use it.'
                    : getEquipmentMode(ex.name) !== 'bb' ? 'For barbell bench, select BB in the equipment chip above.' : '';

                // NEW: Swipe-to-delete wrapper for Custom Workouts
                let wrapperStart = '';
                let wrapperEnd = '';
                let swipeClass = '';
                let dataIdx = '';
                
                if (!isCompleted) {
                    wrapperStart = `
                    <div class="swipe-wrapper" id="swipe-wrapper-${exId}" style="margin-bottom: ${isSupersetNext ? '8px' : '16px'};">
                        <div class="swipe-delete-bg">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>
                            <span>DELETE</span>
                        </div>`;
                    wrapperEnd = `</div>`;
                    swipeClass = 'swipable';
                    dataIdx = `data-exindex="${exIndex}"`;
                }

                    // Escape apostrophes after encoding so editing preserves the original text.
                    const safeNotes = encodeURIComponent(ex.notes || '').replace(/'/g, '%27');

                    // NEW: Smart Note Display Logic
                    let displayNotesHtml = '';
                    if (!isNonExercise) {
                        if (ex.notes) {
                            // Note exists: Show it with a pencil icon
                            // Collapsed to one line by default so a note-heavy program isn't a wall
                            // of text; tapping opens it, and Edit lives inside the open note.
                            const noteOpen = openCoachNotes.has(coachNoteKey(exIndex));
                            displayNotesHtml = `<div class="coach-notes${noteOpen ? ' open' : ''}">
                                <button type="button" class="coach-notes-toggle" aria-expanded="${noteOpen}" onclick="toggleCoachNote(${exIndex}, this)">
                                    <span class="coach-notes-label">Notes</span>
                                    <span class="coach-notes-text">${escapeHtml(ex.notes)}</span>
                                    <svg class="coach-notes-chevron" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
                                </button>
                                <button type="button" class="coach-notes-edit" onclick="openNoteModal(${exIndex}, decodeURIComponent('${safeNotes}'))">Edit note</button>
                            </div>`;
                        } else if (!isCompleted) {
                            // No note yet: Show a subtle "Add Note" button
                            displayNotesHtml = `<div class="coach-notes coach-notes-add" onclick="openNoteModal(${exIndex}, '')">+ Add note</div>`;
                        }
                    }

                    html += `
                    ${wrapperStart}
                    <div class="exercise-container ${liftClass} ${swipeClass}" id="${exId}" ${dataIdx}>
                        <div class="ex-title-container">
                            
                            ${isNonExercise ? '' : `
                            <div class="ex-swap-slot">
                                <button class="btn-warmup-icon"
                                        style="position: static; color: ${warmupColor}; display: flex; align-items: center; justify-content: center; padding: 4px 6px;"
                                        onclick="openSwapModal(${exIndex}, '${escapeJsAttr(ex._originalName || ex.name)}')" title="Swap Exercise">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 0 0 4.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 0 1-15.357-2m15.357 2H15"/></svg>
                                </button>
                            </div>
                            `}
                            
                            <h2 class="ex-title" onclick="${!isNonExercise && !techniqueLift ? `openHistoryOverlay('${escapeJsAttr(ex.name)}')` : ''}" style="${isNonExercise ? 'padding: 0 10px; text-align: center; width: 100%;' : 'cursor:pointer; width: 100%; padding-bottom: 2px;'}">
                                ${variationTitleHtml(ex, exIndex, isNonExercise, techniqueLift)}
                            </h2>
                            
                            ${isNonExercise ? '' : `
                            <button class="btn-warmup-icon" 
                                    style="color: ${warmupColor}; display: flex; align-items: center; justify-content: center; padding: 5px 8px;" 
                                    onclick="openWarmupGenerator('${exId}', ${escapeHtml(JSON.stringify(ex.name))}, ${isMain})" aria-label="Generate warmup">
                                ${warmupSvg}
                            </button>
                            `}
                        </div>

                        ${techniqueLift ? `<div class="exercise-reference-actions"><button type="button" data-technique-cue="${techniqueLift}" onclick="openTechniqueGuide('${techniqueLift}', this)"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 5v15M12 5C8 2 4 3 2 4v15c3-1 6-1 10 1 4-2 7-2 10-1V4c-2-1-6-2-10 1Z"/></svg>${typeof techniqueCueHtml === 'function' ? techniqueCueHtml(techniqueLift) : 'Technique'}</button><button type="button" onclick="openHistoryOverlay('${escapeJsAttr(ex.name)}')">History</button></div>` : ''}

                        ${!isNonExercise && !bwOnly ? (() => {
                            const eqMode = getEquipmentMode(ex.name);
                            const safeExJS = escapeHtml(JSON.stringify(ex.name));
                            const labels = {bw:'BW', bb:'BB', plate:'Plates', plate1:'1 side', '1db':'1DB', '2db':'2DB', cable:'Cable'};
                            // Plate-loaded machine / landmine: its empty weight, tap to set.
                            const baseChip = (eqMode === 'plate' || eqMode === 'plate1')
                                ? `<button class="eq-cycle-chip" onclick="editEquipmentBase(${safeExJS})" style="${hasEquipmentBase(ex.name) ? '' : 'border-color:var(--accent); color:var(--accent);'}">${hasEquipmentBase(ex.name) ? `Empty ${kgDisp(getEquipmentBaseKg(ex.name))} ${unitSuffix()}` : 'Set empty weight'}</button>` : '';
                            const myoChip = !isMain ? `<button class="eq-cycle-chip" onclick="toggleMyoRep(${exIndex})" style="border-color:${isMyo ? 'var(--teal)' : 'var(--border)'}; color:${isMyo ? 'var(--teal)' : 'var(--text-muted)'}; ${isMyo ? 'background:rgba(var(--teal-rgb),0.12);' : ''}">MYO</button>` : '';
                            // Bench only: the video lab opens from a chip, not a full-width button above the sets.
                            const videoChip = techniqueLift === 'bench' ? `<div class="bench-video-entry"><button type="button" class="bench-video-button" aria-label="Analyze video" onclick="openBenchVideoAnalysis('${exId}', this)" ${videoUnavailable ? `disabled aria-describedby="${exId}-video-help"` : ''}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="13" height="14" rx="3"/><path d="m16 10 5-3v10l-5-3"/></svg>Video</button>${videoUnavailable ? `<p id="${exId}-video-help">${videoUnavailable}</p>` : ''}</div>` : '';
                            const dropChip = !isMain ? `<button class="eq-cycle-chip" onclick="toggleDropset(${exIndex})" style="border-color:${isDrop ? 'var(--accent)' : 'var(--border)'}; color:${isDrop ? 'var(--accent)' : 'var(--text-muted)'}; ${isDrop ? 'background:rgba(var(--accent-rgb),0.12);' : ''}">DROP</button>` : '';
                            return `<div class="ex-chip-row"><button class="eq-cycle-chip" onclick="cycleEquipmentMode(${safeExJS})">${labels[eqMode] || 'BB'}</button>${baseChip}${myoChip}${dropChip}${videoChip}</div>`;
                        })() : ''}


                        ${displayNotesHtml}

                        ${!isNonExercise && !bwOnly ? `<div class="global-e1rm" id="global-e1rm-${exId}"><span>${historical1RM}</span>${driftHtml}</div>` : ''}
                    `;

                const numBlocks = ex.blocks.length;

                // MYO-REP: capture activation set load so back-offs default to the same weight
                let myoActivationLoad = null;

                // Compact tables: the column header prints once per run of same-shaped blocks,
                // a ladder (nSuns: nine single-set blocks) gets slim prescription lines, and
                // "Add set" sits only under the exercise's last block.
                const visibleBlockIdx = ex.blocks.map((b, i) => b._deleted ? -1 : i).filter(i => i >= 0);
                const lastVisibleBlock = visibleBlockIdx[visibleBlockIdx.length - 1];
                const isLadder = visibleBlockIdx.length >= 3;
                let lastColKind = null;
                // Last session's sets for this lift, walked in step with the blocks below.
                const lastTime = (isCompleted || isNonExercise) ? null : lastSessionSets(ex.name);
                let lastFlat = 0;

                ex.blocks.forEach((block, bIndex) => {
                    if (block._deleted) return; // block removed via swipe-delete of its only set
                    // AMRAP applies to ONE set in the block (last set when `amrap:true`, or the
                    // 1-based index when `amrap` is a number). The flagged set is RPE 10 with reps
                    // left blank for the lifter to log.
                    const amrapIdx = amrapSetIndex(block);
                    const blockAllAmrap = blockIsAllAmrap(block);
                    const lastSets = lastTime ? lastTime.sets.slice(lastFlat, lastFlat + block.sets) : [];
                    lastFlat += block.sets;
                    const lastHtml = lastSets.length && !block.durationMin
                        ? `<span class="block-last" title="${escapeHtml(fmtShortDate(parseInt(lastTime.id, 10)))}">Last time ${escapeHtml(formatLastTime(lastSets))}</span>` : '';
                    let details = [];
                    if (block.pct) details.push(`${(block.pct * 100).toFixed(0)}%${percentageTrainingMax !== null ? ' TM' : ''}`);
                    if (block.targetRpe) {
                        const _rpe = block.targetRpe;
                        const _rpeCls = _rpe >= 9 ? 'rpe-pill-max' : _rpe >= 8 ? 'rpe-pill-hard' : _rpe >= 7 ? 'rpe-pill-mod' : 'rpe-pill-easy';
                        details.push(`<span class="rpe-pill ${_rpeCls}">RPE ${_rpe.toFixed(1)}</span>`);
                    } else if (blockAllAmrap) {
                        details.push(`<span class="rpe-pill rpe-pill-max">RPE 10.0</span>`);
                    }
                    // Rendered after the scoreboard-style count: "3 × 5" then "@ 77%  RPE 7.0".
                    const pctDetail = details.filter(d => !d.startsWith('<'));
                    const pillDetail = details.filter(d => d.startsWith('<'));
                    const detailsStr = `${pctDetail.length ? `<span class="block-meta">@ ${pctDetail.join(' ')}</span>` : ''}${pillDetail.join('')}`;
                    const dotColor = isMain ? 'var(--accent)' : 'var(--teal)';
                    
                    // SMART DETECTION: Activations are always the first block, OR any single set with 8+ reps
                    // Program-mode myo (buildModeBlocks) is typed: every 'work' block is an activation.
                    const isMyoActivation = isMyo && (ex._mode === 'myo' ? block.type !== 'backoff' : (bIndex === 0 || (block.sets === 1 && block.reps >= 8)));
                    const isMyoBackoff = isMyo && !isMyoActivation;
                    const isDropSet = isDrop && block.type === 'drop';
                    const isDropActivation = isDrop && !isDropSet;
                    const isActivation = isMyoActivation || isDropActivation;

                    if (isMyoBackoff) {
                        // VISUAL LINK FOR MYO-REP BACK-OFFS
                        html += `
                        <div class="block-container" style="padding-top: 0; margin-top: -15px; position: relative;">
                            <div style="position: absolute; left: 35px; top: -10px; bottom: 30px; width: 2px; background: repeating-linear-gradient(to bottom, ${dotColor} 0, ${dotColor} 4px, transparent 4px, transparent 8px); opacity: 0.5;"></div>
                            <div style="padding: 8px 16px 12px 45px; color: var(--text-muted); font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; display: flex; align-items: center; gap: 8px;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${dotColor}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 14 20 9 15 4"></polyline><path d="M4 20v-7a4 4 0 0 1 4-4h12"></path></svg>
                                Myo-Rep Back-offs (${block.sets} x ${block.reps})
                            </div>
                        `;
                    } else if (isDropSet) {
                        // VISUAL LINK FOR DROP SETS — one block per drop, labelled with the strip %
                        html += `
                        <div class="block-container" style="padding-top: 0; margin-top: -15px; position: relative;">
                            <div style="position: absolute; left: 35px; top: -10px; bottom: 30px; width: 2px; background: repeating-linear-gradient(to bottom, var(--accent) 0, var(--accent) 4px, transparent 4px, transparent 8px); opacity: 0.5;"></div>
                            <div style="padding: 8px 16px 12px 45px; color: var(--text-muted); font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; display: flex; align-items: center; gap: 8px;">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="19 12 12 19 5 12"></polyline><line x1="12" y1="5" x2="12" y2="19"></line></svg>
                                Drop ${block.dropNum || bIndex}${block.dropPct ? ` (−${block.dropPct}%)` : ''} — to failure
                            </div>
                        `;
                    } else {
                        const isTimeBased = !!block.durationMin;
                        const rpeInfoIcon = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-bottom: 1px;"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`;
                        const blockCountLabel = isTimeBased
                            ? `<span class="block-count">${block.sets} × ${block.durationMin} min</span>${detailsStr}`
                            : blockAllAmrap
                                ? `<span class="block-count">${block.sets} × AMRAP</span>${detailsStr}`
                                : `<span class="block-count">${block.sets} × ${block.reps}</span>${detailsStr}${amrapIdx !== null ? `<span class="block-meta">set ${amrapIdx} AMRAP</span>` : ''}`;
                        const colHeaders = isTimeBased
                            ? `<div class="set-row header" style="grid-template-columns: 0.5fr 2.2fr ${block.targetRpe ? '1.2fr ' : ''}0.8fr;">
                                <span>Set</span><span style="text-align:left; padding-left: 4px;">Timer</span>${block.targetRpe ? `<span onclick="openRpeHub()" style="cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:4px;line-height:1;" title="RPE Guide">RPE ${rpeInfoIcon}</span>` : ''}<span></span>
                               </div>`
                            : `<div class="set-row header">
                                <span>Set</span>
                                <span>Reps</span>
                                <span onclick="openRpeHub()" style="cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 4px; line-height: 1;" title="RPE Guide">RPE ${rpeInfoIcon}</span>
                                ${bwOnly ? '<span style="grid-column: span 2;">Load</span>' : `<span>${bwAdded ? '± BW' : 'Load'}</span><span>e1RM</span>`}
                                <span></span>
                               </div>`;
                        const colKind = isTimeBased ? `time${block.targetRpe ? '-rpe' : ''}` : 'std';
                        const showCols = colKind !== lastColKind;
                        lastColKind = colKind;
                        html += `
                        <div class="block-container${isLadder ? ' ladder' : ''}${showCols ? '' : ' no-cols'}">
                            <div class="block-header">
                                <span class="block-label">${blockCountLabel}</span>
                                ${lastHtml}
                            </div>
                            ${showCols ? colHeaders : ''}
                        `;
                    }

                    let restSeconds = 120;
                    if (block.targetRpe) {
                        if (isMain) {
                            if (block.type === 'top') {
                                restSeconds = (numBlocks > 2) ? 240 : 210;
                            } else if (block.type === 'backoff') {
                                if (numBlocks > 2) {
                                    restSeconds = (bIndex === 1) ? 180 : 120;
                                } else {
                                    restSeconds = 150;
                                }
                            } else if (block.type === 'work') {
                                restSeconds = 180;
                            }
                        } else {
                            restSeconds = 90;
                        }
                    }
                    // A program-prescribed rest wins over both this default and the RPE scaling at check time.
                    const restFixed = block.restSec > 0;
                    if (restFixed) restSeconds = block.restSec;

                    // --- DRAW STANDARD SETS AND THEIR EXTRAS ---
                    for(let s = 1; s <= block.sets; s++) {
                        const isAmrap = isAmrapSet(block, s);
                        let smartDefaultLoad = '';
                        if (block.pct && percentageTrainingMax !== null) {
                            // Missing exact reference stays blank instead of using another lift's max.
                            if (percentageTrainingMax > 0) smartDefaultLoad = roundForEquipment(percentageTrainingMax * block.pct, ex.name);
                        } else if (block.targetRpe && resolved1RM > 0 && !isAmrap) {
                            // SMART RPE PRE-LOAD: Calculates exact starting weight based on Target RPE
                            const targetPct = rtsPct(block.targetRpe, block.reps) || 0;

                            if (targetPct > 0) {
                                let calcWeight = roundForEquipment(resolved1RM * targetPct, ex.name);
                                if (isBodyweightExercise(ex.name)) {
                                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                                    if (bw > 0) calcWeight = Math.max(bwLoadFloor(ex.name, bw), calcWeight - bw);
                                }
                                smartDefaultLoad = calcWeight;
                            }
                        } else if (block.pct && resolved1RM > 0) {
                            smartDefaultLoad = roundForEquipment(resolved1RM * block.pct, ex.name);
                        } else if (lastUsedWeights[normalizeExName(ex.name)]) {
                            // Fallback to memory if neither PCT nor Target RPE exist
                            const lastUsed = lastUsedWeights[normalizeExName(ex.name)];
                            if (typeof lastUsed === 'object' && lastUsed !== null) {
                                smartDefaultLoad = lastUsed[`_b${bIndex}_s${s}`] || lastUsed.fallback || '';
                            } else {
                                smartDefaultLoad = lastUsed;
                            }
                        }

                        const rowId = `${exId}_b${bIndex}_s${s}`;
                        const repsInputId = `${rowId}_reps`; 
                        const rpeInputId = `${rowId}_rpe`;
                        const loadInputId = `${rowId}_load`;
                        const checkId = `${rowId}_check`;
                        
                        const repsValue = savedSession[repsInputId] || (isAmrap ? '' : block.reps);
                        const rpeValue = savedSession[rpeInputId] || (isAmrap ? '10.0' : (block.targetRpe ? block.targetRpe.toFixed(1) : ''));
                        if (isMyoBackoff && myoActivationLoad !== null && !savedSession[loadInputId]) {
                            smartDefaultLoad = myoActivationLoad;
                        }
                        // DROP SET: default each drop to the activation load stripped by its cumulative factor
                        if (isDropSet && myoActivationLoad !== null && !savedSession[loadInputId]) {
                            const baseAct = parseFloat(myoActivationLoad);
                            if (!isNaN(baseAct) && block.dropFactor) {
                                smartDefaultLoad = roundForEquipment(baseAct * block.dropFactor, ex.name);
                            }
                        }
                        const loadValue = savedSession[loadInputId] || smartDefaultLoad || '';
                        // Refresh the activation reference at EACH activation so multi-activation
                        // drop sets strip from their own group's activation load.
                        if (isActivation && loadValue !== '') {
                            myoActivationLoad = loadValue;
                        }
                        
                        const isChecked = savedSession[checkId] ? 'checked' : '';
                        const disabledAttr = isChecked ? 'disabled' : '';

                        let e1rmCell = `<span><button class="e1rm-btn" id="e1rm-btn-${rowId}" data-exid="${exId}" data-exname="${escapeHtml(ex.name)}" data-rowid="${rowId}" data-e1rm="0"><span class="e1rm-label">Calc</span><span class="e1rm-value">--</span></button></span>`;

                        const repsClass = 'input-box saveable calc-trigger';
                        const rpeClass = 'input-box input-rpe saveable calc-trigger';
                        const loadClass = `input-box saveable calc-trigger ${isMain ? 'main-load' : 'acc-load'}`;

                        let setHtml;
                        if (block.durationMin) {
                            // TIME-BASED SET ROW
                            const durationKey = `${rowId}_duration`;
                            const overrideMin = parseFloat(savedSession[durationKey]);
                            const effMin = (!isNaN(overrideMin) && overrideMin > 0) ? overrideMin : block.durationMin;
                            const targetSec = Math.round(effMin * 60);
                            const tmm = String(Math.floor(effMin)).padStart(2, '0');
                            const tss = String(Math.round((effMin % 1) * 60)).padStart(2, '0');
                            const hasRpe = !!block.targetRpe;
                            const ts = window.exTimerState && window.exTimerState[rowId];
                            const playIcon = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
                            const pauseIcon = `<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>`;
                            const checkIcon = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
                            let timerDisp = `${tmm}:${tss}`;
                            let timerBtnHtml = playIcon;
                            let timerBtnClass = '';
                            if (isChecked) {
                                timerBtnHtml = checkIcon; timerBtnClass = ' done';
                            } else if (ts && ts.done) {
                                timerBtnHtml = checkIcon; timerBtnClass = ' done';
                            } else if (ts && ts.startMs != null) {
                                const el = ts.running
                                    ? Math.floor((Date.now() - ts.startMs) / 1000)
                                    : (ts.pausedElapsed || 0);
                                timerDisp = `${String(Math.floor(el/60)).padStart(2,'0')}:${String(el%60).padStart(2,'0')}`;
                                timerBtnHtml = ts.running ? pauseIcon : playIcon;
                            }
                            const targetLabel = `${tmm}:${tss}`;
                            setHtml = `
                            <div class="set-row timer-row${hasRpe ? ' has-rpe' : ''}">
                                <span>${s}</span>
                                <div class="ex-timer-wrap">
                                    <button class="ex-timer-btn${timerBtnClass}" id="ex-timer-btn-${rowId}" onclick="window.toggleExTimer('${rowId}',${targetSec})" ${isChecked ? 'disabled' : ''}>${timerBtnHtml}</button>
                                    <span class="ex-timer-disp" id="ex-timer-disp-${rowId}">${timerDisp}</span>
                                    <span class="ex-timer-target" onclick="window.editExTimerTarget('${rowId}', ${effMin})" title="Tap to edit target">/ ${targetLabel}</span>
                                </div>
                                ${hasRpe ? `<span><input type="number" id="${rpeInputId}" class="${rpeClass}" data-rowid="${rowId}" data-targetrpe="${block.targetRpe}" value="${rpeValue}" step="0.5" inputmode="none" oninput="if(window.colorizeRpe) window.colorizeRpe(this)" ${disabledAttr}></span>` : ''}
                                <span class="check-circle ${isChecked}" id="${checkId}" data-rest="0" data-norest="true" data-timerrow="true" onclick="toggleCheck(this)"></span>
                            </div>`;
                        } else {
                            const setNote = savedSession[`${rowId}_note`];
                            const noteTapAttr = !isCompleted ? `class="set-num" onclick="openSetNote('${rowId}')" title="Tap to add a set note"` : '';
                            setHtml = `
                            <div class="set-row">
                                <span ${noteTapAttr}>${s}${setNote ? '<span class="set-note-dot" aria-label="Has a note"></span>' : ''}</span>
                                <span><input type="number" id="${repsInputId}" class="${repsClass}" data-rowid="${rowId}" value="${repsValue}" placeholder="${isAmrap ? 'max' : ''}" ${isAmrap ? 'aria-label="Reps achieved (AMRAP)"' : ''} inputmode="numeric" ${disabledAttr}></span>
                                <span><input type="number" id="${rpeInputId}" class="${rpeClass}" data-rowid="${rowId}" data-targetrpe="${isAmrap ? '10' : (block.targetRpe || '')}" value="${rpeValue}" step="0.5" inputmode="none" oninput="if(window.colorizeRpe) window.colorizeRpe(this)" ${disabledAttr}></span>
                                ${bwOnly ? '<span class="bw-only-load">Bodyweight</span>' : `<span style="position:relative; display:flex; align-items:center; justify-content:center; width: 100%;">
                                    <input type="number" id="${loadInputId}" class="${loadClass}" data-rowid="${rowId}" data-pct="${block.pct || ''}" data-training-max="${percentageTrainingMax !== null && !!block.pct}" data-exname="${escapeHtml(ex.name)}" data-exid="${exId}" value="${bwAdded && !parseFloat(loadValue) ? '' : entryFromKg(loadValue)}" placeholder="${bwAdded ? `±${unitSuffix()}` : unitSuffix()}" inputmode="decimal" style="width: 100%;" ${disabledAttr}>
                                    ${bwAdded ? `<button type="button" class="bw-sign-btn" onclick="flipLoadSign(event, '${loadInputId}')" aria-label="Switch between assisted and added weight" ${disabledAttr}>±</button>` : ''}
                                    ${!isPlateMode(getEquipmentMode(ex.name)) ? '' : `
                                    <button class="plate-btn" onclick="togglePlateBalloon(event, '${loadInputId}')" aria-label="Show plates per side"><span class="plate-strip" data-load="${loadInputId}"></span></button>`}
                                </span>
                                ${e1rmCell}`}
                                <span class="check-circle ${isChecked}" id="${checkId}" data-rest="${restSeconds}" ${restFixed ? 'data-restfixed="true"' : ''} data-blocktype="${block.type}" ${isSupersetNext ? 'data-superset="true"' : ''} ${isActivation ? 'data-myotype="activation"' : ''} ${isMyoBackoff ? 'data-myotype="backoff"' : ''} ${isDropSet ? `data-myotype="drop" data-dropfactor="${block.dropFactor || ''}"` : ''} onclick="toggleCheck(this)"></span>
                            </div>${setNote ? `<div class="set-note-line">${escapeHtml(setNote)}</div>` : ''}`;
                        }

                        const videoCaption = videoAnalysisCaption(savedSession[`${rowId}_video`]);
                        if (videoCaption) setHtml += `<div class="video-set-summary" data-video-row="${rowId}">${videoCaption}</div>`;

                        // Wrap it in the Swipe-to-delete wrapper if the workout is active
                        if (!isCompleted) {
                            html += `
                            <div class="swipe-wrapper set-swipe">
                                <div class="swipe-delete-bg" style="right: 15px;"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></div>
                                <div class="set-swipable" data-exindex="${exIndex}" data-bindex="${bIndex}" data-setnum="${s}">
                                    ${setHtml}
                                </div>
                            </div>`;
                        } else {
                            html += setHtml;
                        }

                        // NEW: Immediately draw any extra target sets spawned by THIS specific set
                        const extrasKey = `extras_${exIndex}_${bIndex}_s${s}`;
                        const extrasArray = savedSession[extrasKey] || [];
                        
                        extrasArray.forEach((extraData, eIdx) => {
                            const extraRowId = `${rowId}_extra_${eIdx}`;
                            const eRepsValue = savedSession[`${extraRowId}_reps`] || extraData.reps;
                            const eRpeValue = savedSession[`${extraRowId}_rpe`] || extraData.rpe;
                            const eLoadValue = savedSession[`${extraRowId}_load`] || extraData.weight;
                            const eIsChecked = savedSession[`${extraRowId}_check`] ? 'checked' : '';
                            const eDisabledAttr = eIsChecked ? 'disabled' : '';
                            
                            const themeColor = isMain ? 'var(--accent)' : 'var(--teal)';

                            const isLatestExtra = (eIdx === extrasArray.length - 1);
                            const canDismiss = isLatestExtra && !eIsChecked;
                            const setLabel = canDismiss ?
                                `<button class="target-dismiss-chip" style="--tc:${themeColor};" onclick="event.stopPropagation();dismissTargetSet(${exIndex},${bIndex},'s${s}',${eIdx})">SKIP</button>` :
                                isLatestExtra ?
                                `<span style="color: ${themeColor}; font-size: 11px; line-height: 1; text-align: center; font-weight:800;">TARGET<br>SET</span>` :
                                `<span>${s}.${eIdx + 1}</span>`;
                                
                            const borderStyle = isLatestExtra ? `border: 1px dashed ${themeColor};` : `border: 1px solid transparent;`;

                            html += `
                            <div class="set-row" style="${borderStyle} margin-top: 8px;">
                                ${setLabel}
                                <span><input type="number" id="${extraRowId}_reps" class="input-box saveable calc-trigger" data-rowid="${extraRowId}" value="${eRepsValue}" inputmode="numeric" ${eDisabledAttr}></span>
                                <span><input type="number" id="${extraRowId}_rpe" class="input-box saveable calc-trigger input-rpe" style="opacity: ${eDisabledAttr ? '0.6' : '1'};" data-rowid="${extraRowId}" data-targetrpe="${extraData.rpe || ''}" value="${eRpeValue}" step="0.5" inputmode="none" oninput="if(window.colorizeRpe) window.colorizeRpe(this)" ${eDisabledAttr}></span>
                                <span style="position:relative; display:flex; align-items:center; justify-content:center; width: 100%;">
                                    <input type="number" id="${extraRowId}_load" class="input-box saveable calc-trigger ${isMain ? 'main-load' : 'acc-load'}" data-rowid="${extraRowId}" data-exname="${escapeHtml(ex.name)}" data-exid="${exId}" value="${bwAdded && !parseFloat(eLoadValue) ? '' : entryFromKg(eLoadValue)}" placeholder="${bwAdded ? `±${unitSuffix()}` : unitSuffix()}" inputmode="decimal" style="width: 100%;" ${eDisabledAttr}>
                                    ${bwAdded ? `<button type="button" class="bw-sign-btn" onclick="flipLoadSign(event, '${extraRowId}_load')" aria-label="Switch between assisted and added weight" ${eDisabledAttr}>±</button>` : ''}
                                    ${!isPlateMode(getEquipmentMode(ex.name)) ? '' : `
                                    <button class="plate-btn" onclick="togglePlateBalloon(event, '${extraRowId}_load')" aria-label="Show plates per side"><span class="plate-strip" data-load="${extraRowId}_load"></span></button>`}
                                </span>
                                <span><button class="e1rm-btn" id="e1rm-btn-${extraRowId}" data-exid="${exId}" data-exname="${escapeHtml(ex.name)}" data-rowid="${extraRowId}" data-e1rm="0"><span class="e1rm-label">Calc</span><span class="e1rm-value">--</span></button></span>
                                <span class="check-circle ${eIsChecked}" id="${extraRowId}_check" data-rest="${restSeconds}" ${restFixed ? 'data-restfixed="true"' : ''} data-blocktype="${block.type}" ${isSupersetNext ? 'data-superset="true"' : ''} ${isActivation ? 'data-myotype="activation"' : ''} ${isMyoBackoff ? 'data-myotype="backoff"' : ''} ${isDropSet ? `data-myotype="drop" data-dropfactor="${block.dropFactor || ''}"` : ''} onclick="toggleCheck(this)"></span>
                            </div>${videoAnalysisCaption(savedSession[`${extraRowId}_video`]) ? `<div class="video-set-summary" data-video-row="${extraRowId}">${videoAnalysisCaption(savedSession[`${extraRowId}_video`])}</div>` : ''}`;
                        });
                    }
                    
                    // NEW: Add Set Button at the bottom of the block
                    if (!isCompleted && bIndex === lastVisibleBlock) {
                        html += `<div class="add-set-row"><button class="add-set-btn" onclick="addSetToBlock(${exIndex}, ${bIndex})">+ Add set</button></div>`;
                    }
                    
                    html += `</div>`; // Close block-container
                });
                html += `</div>`;
                html += wrapperEnd; // Close the swipe wrapper
                
                // --- SUPERSET CONTROLS ---
                if (!isCompleted && displayIndex < displayExercises.length - 1) {
                    const linkColor = isSupersetNext ? 'var(--text-main)' : 'var(--text-muted)';
                    const borderColor = isSupersetNext ? 'var(--text-main)' : 'var(--border)';
                    const linkGlow = isSupersetNext ? '0 0 10px rgba(var(--tint-rgb),0.3)' : '0 4px 10px rgba(0,0,0,0.5)';
                    const linkOpacity = isSupersetNext ? '1' : '0.5';
                    
                    html += `
                    <div style="display: flex; justify-content: center; align-items: center; gap: 12px; margin-top: 0px; margin-bottom: ${isSupersetNext ? '8px' : '16px'}; position: relative; z-index: 10;">
                        <button onclick="toggleSuperset(${exIndex})" style="background: var(--card); border: 2px solid ${borderColor}; color: ${linkColor}; opacity: ${linkOpacity}; border-radius: 50%; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; cursor: pointer; transition: 0.2s; box-shadow: ${linkGlow};" title="Link as Superset">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                        </button>
                    </div>`;
                }
            });
            
            html += `</div>`; // CLOSE THE PREVIEW WRAPPER FIRST!
            
            // Show Add Exercise & Reorder for ANY uncompleted workout
            if (!isCompleted) {
                html += `
                <div style="display: flex; gap: 12px; margin-top: 20px; margin-bottom: 20px;">
                    <button class="action-btn" style="flex: 1; background: rgba(var(--tint-rgb),0.05); color: var(--text-main); border: 1px dashed var(--border); margin: 0; padding: 15px; font-size: 14px;" onclick="openAddExerciseModal()">+ Add</button>
                    <button class="action-btn" style="flex: 1; background: rgba(var(--tint-rgb),0.05); color: var(--text-main); border: 1px dashed var(--border); margin: 0; padding: 15px; font-size: 14px;" onclick="openReorderModal()">⇅ Reorder</button>
                </div>`;
            }
            
            html += bottomActionUI;
            
            container.innerHTML = html;
            attachListeners();
            paintPlateStrips();
            // While the session is running the week strip, day tabs and program tools fold
            // away behind the "Week n, day n" line in the header (toggleWorkoutNav).
            const wScreen = document.getElementById('workout-screen');
            wScreen.classList.toggle('session-live', !!isActive);
            const whereBtn = document.getElementById('workout-where');
            if (whereBtn) whereBtn.firstElementChild.textContent = `Week ${selectedWeek}, day ${selectedDay}`;
            syncDoneExercises();
            
            // Initialize swipe logic for ANY uncompleted workout
            if (!isCompleted) {
                setupSwipeToDelete();
            }
            if (isActive) {
                setupSlider(); 
                if (typeof startWorkoutTimer === 'function') startWorkoutTimer();
            } else {
                if (typeof workoutDurationInterval !== 'undefined') clearInterval(workoutDurationInterval);
                const timerEl = document.getElementById('workout-duration');
                if (timerEl) timerEl.style.display = 'none';
            }
            
            // Init RPE colors
            document.querySelectorAll('.input-rpe').forEach(el => {
                if (typeof window.colorizeRpe === 'function') window.colorizeRpe(el);
            });
        }

        window.toggleWorkoutNav = function() {
            const s = document.getElementById('workout-screen');
            const open = s.classList.toggle('show-nav');
            document.getElementById('workout-where').setAttribute('aria-expanded', open);
        };

        // Finished exercises fold to one line during a live session. Reopened ones are
        // remembered (per workout key + exercise) so a re-render doesn't fold them again.
        const reopenedDone = new Set();
        function syncDoneExercises() {
            const screen = document.getElementById('workout-screen');
            if (!screen) return;
            const live = screen.classList.contains('session-live');
            const key = getWorkoutKey();
            let anyChecked = false;
            document.querySelectorAll('#workout-container .exercise-container').forEach(card => {
                const checks = card.querySelectorAll('.check-circle');
                const done = card.querySelectorAll('.check-circle.checked').length;
                if (done) anyChecked = true;
                const allDone = live && checks.length > 0 && done === checks.length;
                const id = key + '|' + card.id;
                if (!allDone) reopenedDone.delete(id);
                const fold = allDone && !reopenedDone.has(id);
                let line = card.querySelector('.ex-done-line');
                if (allDone && !line) {
                    line = document.createElement('button');
                    line.type = 'button';
                    line.className = 'ex-done-line';
                    line.onclick = () => {
                        if (card.classList.contains('done-folded')) reopenedDone.add(id); else reopenedDone.delete(id);
                        syncDoneExercises();
                    };
                    card.querySelector('.ex-title-container').after(line);
                }
                if (!allDone && line) { line.remove(); line = null; }
                if (line) {
                    // Heaviest loaded set of the card, as "92.5 kg × 4".
                    let top = null;
                    card.querySelectorAll('.set-row:not(.header)').forEach(row => {
                        const load = loadFieldKg(row.querySelector('.main-load, .acc-load'));
                        const reps = parseInt((row.querySelector('input[id$="_reps"]') || {}).value, 10);
                        if (load > 0 && (!top || load > top.load)) top = { load, reps };
                    });
                    const sets = `${done} ${done === 1 ? 'set' : 'sets'} done`;
                    const topTxt = top ? `, top set ${kgDisp(top.load)} ${unitSuffix()}${top.reps > 0 ? ' × ' + top.reps : ''}` : '';
                    line.setAttribute('aria-expanded', !fold);
                    line.innerHTML = `<span>${sets}${topTxt}</span><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>`;
                }
                card.classList.toggle('done-folded', fold);
            });
            screen.classList.toggle('sets-started', live && anyChecked);
        }
        // toggleCheck doesn't re-render, so re-evaluate shortly after any check tap
        // (the pause lets the tick land before the card folds).
        document.addEventListener('click', (e) => {
            if (e.target.closest && e.target.closest('#workout-container .check-circle')) setTimeout(syncDoneExercises, 450);
        });

        function setupSlider() {
            const thumb = document.getElementById('slider-thumb');
            const track = document.getElementById('slider-track');
            const container = document.getElementById('finish-slider');
            if(!thumb || !container) return;
            
            let isDraggingThumb = false;
            let isDraggingContainer = false;
            let isScrolling = false;
            let startX = 0, startY = 0;
            let maxSlide = 0; 

            // --- THUMB LOGIC (Slide Right to Finish) ---
            const onThumbStart = (e) => {
                isDraggingThumb = true;
                maxSlide = container.offsetWidth - 76; 
                startX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                thumb.style.transition = 'none';
                track.style.transition = 'none';
                thumb.classList.add('dragging');
                track.classList.add('dragging');
            };

            const onThumbMove = (e) => {
                if (!isDraggingThumb) return;
                if (e.cancelable) e.preventDefault(); 
                
                let currentX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                let diff = currentX - startX;
                
                if (diff < 0) diff = 0;
                if (diff > maxSlide) diff = maxSlide;
                
                thumb.style.transform = `translateX(${diff}px)`;
                track.style.width = `${diff + 76}px`;
                
                const text = container.querySelector('.slider-text');
                if (text) text.style.opacity = 1 - (diff / maxSlide);

                if (diff >= maxSlide - 5) {
                    isDraggingThumb = false;
                    thumb.classList.remove('dragging');
                    track.classList.remove('dragging');
                    toggleWorkoutState('finish');
                }
            };

            const onThumbEnd = () => {
                if (!isDraggingThumb) return;
                isDraggingThumb = false;
                thumb.classList.remove('dragging');
                track.classList.remove('dragging');
                thumb.style.transition = 'transform 0.3s ease';
                track.style.transition = 'width 0.3s ease';
                thumb.style.transform = `translateX(0px)`;
                track.style.width = `0%`;
                const text = container.querySelector('.slider-text');
                if (text) text.style.opacity = 1;
            };

            thumb.addEventListener('touchstart', onThumbStart, {passive: true});
            document.addEventListener('touchmove', onThumbMove, {passive: false});
            document.addEventListener('touchend', onThumbEnd);
            document.addEventListener('touchcancel', onThumbEnd);
            
            thumb.addEventListener('mousedown', onThumbStart);
            document.addEventListener('mousemove', onThumbMove, {passive: false});
            document.addEventListener('mouseup', onThumbEnd);
            
            // --- CONTAINER LOGIC (Swipe Left to Stop) ---
            const onContainerStart = (e) => {
                if (e.target.closest('#slider-thumb')) return; 
                isDraggingContainer = true;
                isScrolling = false;
                startX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                startY = e.type.includes('mouse') ? e.clientY : (e.touches ? e.touches[0].clientY : 0);
                container.style.transition = 'none';
            };
            
            const onContainerMove = (e) => {
                if (!isDraggingContainer) return;
                let currentX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                let currentY = e.type.includes('mouse') ? e.clientY : (e.touches ? e.touches[0].clientY : 0);
                let diffX = currentX - startX;
                let diffY = Math.abs(currentY - startY);
                
                if (!isScrolling && diffY > 10 && diffY > Math.abs(diffX)) isScrolling = true;
                if (isScrolling) return;
                
                if (diffX < 0) {
                    if (e.cancelable) e.preventDefault();
                    container.style.transform = `translateX(${diffX}px)`;
                }
            };
            
            const onContainerEnd = (e) => {
                if (!isDraggingContainer) return;
                isDraggingContainer = false;
                container.style.transition = 'transform 0.2s cubic-bezier(0.25, 0.8, 0.25, 1)';
                
                let currentX = e.type.includes('mouse') ? e.clientX : (e.changedTouches ? e.changedTouches[0].clientX : 0);
                let diffX = currentX - startX;
                
                if (!isScrolling && diffX < -100) {
                    container.style.transform = `translateX(-100%)`;
                    setTimeout(() => {
                        container.style.transform = `translateX(0px)`;
                        cancelActiveWorkout();
                    }, 200);
                } else {
                    container.style.transform = `translateX(0px)`;
                }
            };
            
            container.addEventListener('touchstart', onContainerStart, {passive: true});
            container.addEventListener('touchmove', onContainerMove, {passive: false});
            container.addEventListener('touchend', onContainerEnd);
            container.addEventListener('touchcancel', onContainerEnd);
            
            container.addEventListener('mousedown', onContainerStart);
            container.addEventListener('mousemove', onContainerMove);
            container.addEventListener('mouseup', onContainerEnd);
            container.addEventListener('mouseleave', onContainerEnd);
        }

        function setupSwipeToDelete() {
            const bindSwipe = (el, threshold, onTrigger) => {
                let startX = 0, startY = 0, currentX = 0, isDragging = false, isScrolling = false;
                
                const startDrag = (e) => {
                    const tgt = e.target;
                    // Allow swipe on disabled inputs (checked sets); block only on active inputs and buttons
                    if ((tgt.tagName.toLowerCase() === 'input' && !tgt.disabled) || tgt.tagName.toLowerCase() === 'button' || tgt.closest('button')) return;

                    // Elegantly prevents the parent exercise from swiping when you are dragging a child set!
                    if (el.classList.contains('exercise-container') && e.target.closest('.set-swipable')) return;
                    
                    startX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                    startY = e.type.includes('mouse') ? e.clientY : (e.touches ? e.touches[0].clientY : 0);
                    isDragging = true; isScrolling = false;
                    el.classList.add('swiping');
                };
                
                const moveDrag = (e) => {
                    if (!isDragging) return;
                    
                    let clientX = e.type.includes('mouse') ? e.clientX : (e.touches ? e.touches[0].clientX : 0);
                    let clientY = e.type.includes('mouse') ? e.clientY : (e.touches ? e.touches[0].clientY : 0);
                    let diffX = clientX - startX;
                    let diffY = Math.abs(clientY - startY);
                    
                    if (!isScrolling && diffY > 10 && diffY > Math.abs(diffX)) isScrolling = true;
                    if (isScrolling) return;
                    
                    currentX = diffX;
                    if (currentX < 0) {
                        if (e.cancelable) e.preventDefault();
                        el.style.transform = `translateX(${currentX}px)`;
                    }
                };
                
                const endDrag = (e) => {
                    if (!isDragging) return;
                    isDragging = false;
                    el.classList.remove('swiping');
                    if (!isScrolling && currentX < threshold) {
                        el.style.transform = `translateX(-100%)`;
                        setTimeout(onTrigger, 200);
                    } else {
                        el.style.transform = `translateX(0px)`;
                    }
                    currentX = 0;
                };
                
                el.addEventListener('touchstart', startDrag, {passive: true});
                el.addEventListener('touchmove', moveDrag, {passive: false});
                el.addEventListener('touchend', endDrag);
                el.addEventListener('mousedown', startDrag);
                el.addEventListener('mousemove', moveDrag);
                el.addEventListener('mouseup', endDrag);
                el.addEventListener('mouseleave', endDrag);
            };

            document.querySelectorAll('.exercise-container.swipable').forEach(el => {
                const exIndex = parseInt(el.dataset.exindex);
                bindSwipe(el, -100, () => showUndoToast('Exercise deleted', () => deleteCustomExercise(exIndex), () => renderWorkout()));
            });

            document.querySelectorAll('.set-swipable').forEach(el => {
                const ei = parseInt(el.dataset.exindex), bi = parseInt(el.dataset.bindex), sn = parseInt(el.dataset.setnum);
                bindSwipe(el, -80, () => showUndoToast('Set deleted', () => deleteSetFromBlock(ei, bi, sn), () => renderWorkout()));
            });
        }

        // Keep all row fields (including notes, durations and target sets) attached to
        // their exercise/block/set when a custom template or a set is spliced.
        function reindexSessionAfterDelete(session, exIndex, bIndex = null, setNum = null) {
            const remap = (e, b = null, s = null) => {
                if (bIndex === null) {
                    if (e === exIndex) return null;
                    return [e > exIndex ? e - 1 : e, b, s];
                }
                if (e !== exIndex) return [e, b, s];
                if (setNum === null) {
                    if (b === bIndex) return null;
                    return [e, b > bIndex ? b - 1 : b, s];
                }
                if (b !== bIndex) return [e, b, s];
                if (s === setNum) return null;
                return [e, b, s > setNum ? s - 1 : s];
            };
            const result = {};
            Object.entries(session).forEach(([key, value]) => {
                const row = key.match(/^ex-(\d+)_b(\d+)_s(\d+)(.*)$/);
                const extra = key.match(/^extras_(\d+)_(\d+)_s(\d+)$/);
                const match = row || extra;
                if (match) {
                    const mapped = remap(Number(match[1]), Number(match[2]), Number(match[3]));
                    if (mapped) result[row ? `ex-${mapped[0]}_b${mapped[1]}_s${mapped[2]}${row[4]}` : `extras_${mapped[0]}_${mapped[1]}_s${mapped[2]}`] = value;
                } else {
                    result[key] = value;
                }
            });
            if (setNum === null) {
                if (result.modifiedBlocks) {
                    result.modifiedBlocks = Object.fromEntries(Object.entries(result.modifiedBlocks).flatMap(([key, value]) => {
                        const [e, b] = key.split('_').map(Number);
                        const mapped = remap(e, b);
                        return mapped ? [[`${mapped[0]}_${mapped[1]}`, value]] : [];
                    }));
                }
                if (result.deletedBlocks) {
                    result.deletedBlocks = result.deletedBlocks.flatMap(key => {
                        const [e, b] = key.split('_').map(Number);
                        const mapped = remap(e, b);
                        return mapped ? [`${mapped[0]}_${mapped[1]}`] : [];
                    });
                }
                if (bIndex === null) {
                    ['swappedNames', 'supersets', 'modifiedNotes', 'modifiedExBlocks'].forEach(field => {
                        if (result[field]) result[field] = Object.fromEntries(Object.entries(result[field]).flatMap(([key, value]) => {
                            const mapped = remap(Number(key));
                            return mapped ? [[mapped[0], value]] : [];
                        }));
                    });
                    ['customOrder', 'deletedIndices'].forEach(field => {
                        if (result[field]) result[field] = result[field].flatMap(e => {
                            const mapped = remap(Number(e));
                            return mapped ? [mapped[0]] : [];
                        });
                    });
                }
            }
            return result;
        }

        window.deleteCustomExercise = function(exIndex) {
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            if (isCustomProgram) {
                db[currentProgram].weeks[selectedWeek][selectedDay].splice(exIndex, 1);
                const key = getWorkoutKey();
                localStorage.setItem(key, JSON.stringify(reindexSessionAfterDelete(safeParse(key, {}), exIndex)));
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                const key = getWorkoutKey();
                let savedSession = safeParse(key, {});
                const baseLen = db[currentProgram]?.weeks[selectedWeek]?.[selectedDay]?.length || 0;
                
                if (exIndex >= baseLen) {
                    if (!savedSession.addedExercises) savedSession.addedExercises = [];
                    savedSession.addedExercises[exIndex - baseLen].isDeleted = true;
                } else {
                    if (!savedSession.deletedIndices) savedSession.deletedIndices = [];
                    savedSession.deletedIndices.push(exIndex);
                }
                localStorage.setItem(key, JSON.stringify(savedSession));
            }
            renderWorkout(); 
        };

        window.openSwapModal = function(exIndex, originalName) {
            window.swapTargetExIndex = exIndex;
            window.swapOriginalName = originalName;
            populateExerciseDatalist();
            document.getElementById('swap-ex-name').value = '';
            document.getElementById('swap-exercise-modal').style.display = 'flex';
        };

        window.openAddExerciseModal = function() {
            populateExerciseDatalist();
            document.getElementById('add-exercise-modal').style.display = 'flex';
        };

        // Autocomplete source for the Swap / Add name inputs: canonical alias targets,
        // every name already logged in history, and every name in the loaded programs.
        // Free-text entry is how alias fragmentation happens — suggest known names first.
        function populateExerciseDatalist() {
            const dl = document.getElementById('exercise-name-list');
            if (!dl) return;
            const names = new Set();
            Object.values(EXERCISE_ALIASES).forEach(n => names.add(n));
            (workoutHistoryCache || []).forEach(log => (log.details || []).forEach(e => { if (e && e.name) names.add(normalizeExName(e.name)); }));
            if (typeof db !== 'undefined') {
                Object.keys(db).forEach(pid => {
                    const weeks = (db[pid] && db[pid].weeks) || {};
                    Object.keys(weeks).forEach(w => Object.keys(weeks[w] || {}).forEach(d =>
                        (weeks[w][d] || []).forEach(ex => { if (ex && ex.name) names.add(ex.name); })
                    ));
                });
            }
            dl.innerHTML = Array.from(names).sort().map(n => `<option value="${escapeHtml(n)}"></option>`).join('');
        }

        // Per-set note: tap the set number to attach a short note (equipment, cues, pain flags).
        // Stored in the session blob as `${rowId}_note`, carried into the history log by generateSummary.
        // The app's own sheet, not a browser prompt. Chips add common notes as comma-separated
        // items; Variant A and B (technique tests) replace each other in place. Save note or
        // Enter saves, Escape / backdrop / Cancel leave the note as it was, Remove note deletes it.
        const SET_NOTE_CHIPS = [['Variant A', 'ab'], ['Variant B', 'ab'], null, ['Belt'], ['Sleeves'], ['Wraps'], ['Straps'], ['Paused']];
        let setNoteSheet = null;
        function toggleNoteItem(text, label, group) {
            const items = String(text || '').split(',').map(t => t.trim()).filter(Boolean);
            const same = t => t.toLowerCase() === label.toLowerCase();
            const at = items.findIndex(same);
            if (at >= 0) { items.splice(at, 1); return items.join(', '); }
            const siblings = group ? SET_NOTE_CHIPS.filter(c => c && c[1] === group && c[0] !== label).map(c => c[0].toLowerCase()) : [];
            const sib = items.findIndex(t => siblings.includes(t.toLowerCase()));
            if (sib >= 0) items[sib] = label; else items.push(label);
            return items.join(', ');
        }
        window.openSetNote = function(rowId) {
            const workoutKey = getWorkoutKey();
            const noteKey = `${rowId}_note`;
            const current = safeParse(workoutKey, {})[noteKey] || '';
            const m = String(rowId).match(/^ex-(\d+)_b\d+_s(\d+)/);
            const ex = m ? (getActiveExercises(currentProgram, selectedWeek, selectedDay, workoutKey) || [])[+m[1]] : null;
            const repsInput = document.getElementById(`${rowId}_reps`);
            const numCell = repsInput && repsInput.closest('.set-row') ? repsInput.closest('.set-row').querySelector(':scope > span') : null;
            const setLabel = numCell && numCell.firstChild ? numCell.firstChild.textContent.trim() : (m ? m[2] : '');
            const reps = repsInput ? repsInput.value : '';
            const load = loadFieldKg(document.getElementById(`${rowId}_load`));
            const rpeInput = document.getElementById(`${rowId}_rpe`);
            const rpe = rpeInput ? rpeInput.value : '';
            const context = (load ? `${kgDisp(load)} ${unitSuffix()} × ${reps || '?'}` : (reps ? `${reps} reps` : '')) + (rpe ? ` @ ${rpe}` : '');
            const title = `${ex ? ex.name + ', ' : ''}set ${setLabel}`;

            setNoteSheet = setNoteSheet || createSheet('set-note-sheet', 'sn-title');
            const sheet = setNoteSheet.show(`
                <div class="sn-head">
                    <div class="sn-titles"><h2 class="sn-title" id="sn-title">${escapeHtml(title)}</h2>${context ? `<p class="sn-context">${escapeHtml(context)}</p>` : ''}</div>
                    <button type="button" class="sn-save" data-sn="save">Save note</button>
                </div>
                <div class="sn-chips" role="group" aria-label="Quick notes">${SET_NOTE_CHIPS.map(c => c ? `<button type="button" class="sn-chip" data-chip="${escapeHtml(c[0])}" data-group="${c[1] || ''}" aria-pressed="false">${escapeHtml(c[0])}</button>` : '<span class="sn-chip-sep" aria-hidden="true"></span>').join('')}</div>
                <textarea class="sn-text" rows="3" maxlength="200" enterkeyhint="done" placeholder="A cue, the grip, what felt off" aria-label="Note for set ${escapeHtml(setLabel)}"></textarea>
                <div class="sn-foot">
                    ${current ? '<button type="button" class="sn-remove" data-sn="remove">Remove note</button>' : ''}
                    <button type="button" class="sn-cancel" data-sheet-close>Cancel</button>
                </div>`);
            const box = sheet.querySelector('.sn-text');
            box.value = current;
            const syncChips = () => {
                const items = box.value.split(',').map(t => t.trim().toLowerCase());
                sheet.querySelectorAll('.sn-chip').forEach(b => b.setAttribute('aria-pressed', String(items.includes(b.dataset.chip.toLowerCase()))));
            };
            const commit = value => {
                saveSessionState(noteKey, value ? value : undefined);
                flushSessionState();
                setNoteSheet.close();
                renderWorkout();
            };
            syncChips();
            box.addEventListener('input', syncChips);
            box.addEventListener('keydown', e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); commit(box.value.trim()); }
            });
            sheet.querySelectorAll('.sn-chip').forEach(b => b.addEventListener('click', () => {
                box.value = toggleNoteItem(box.value, b.dataset.chip, b.dataset.group);
                syncChips();
                box.focus({ preventScroll: true });
            }));
            sheet.querySelector('[data-sn="save"]').addEventListener('click', () => commit(box.value.trim()));
            const remove = sheet.querySelector('[data-sn="remove"]');
            if (remove) remove.addEventListener('click', () => commit(''));
            box.focus({ preventScroll: true });
            box.setSelectionRange(box.value.length, box.value.length);
        };

        window.submitSwapExercise = function() {
            const newName = document.getElementById('swap-ex-name').value.trim();
            if (!newName) return;

            const exIndex = window.swapTargetExIndex;
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');

            if (isCustomProgram) {
                db[currentProgram].weeks[selectedWeek][selectedDay][exIndex].name = newName;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                // Save as a program-level swap keyed by the DB original name
                // so all other instances of this exercise across the program are swapped too
                const originalName = window.swapOriginalName;
                const programSwaps = safeParse(`programSwaps_${currentProgram}`, {});
                programSwaps[originalName] = newName;
                localStorage.setItem(`programSwaps_${currentProgram}`, JSON.stringify(programSwaps));
            }

            document.getElementById('swap-exercise-modal').style.display = 'none';
            renderWorkout();
        };
        window.toggleSuperset = function(exIndex) {
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            
            if (isCustomProgram) {
                const ex = db[currentProgram].weeks[selectedWeek][selectedDay][exIndex];
                ex.supersetNext = !ex.supersetNext;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                const key = getWorkoutKey();
                let savedSession = safeParse(key, {});
                if (!savedSession.supersets) savedSession.supersets = {};
                // Toggle from what is on screen: the link may come from the program itself.
                const shown = getActiveExercises(currentProgram, selectedWeek, selectedDay, key)[exIndex];
                savedSession.supersets[exIndex] = !(shown && shown.supersetNext);
                localStorage.setItem(key, JSON.stringify(savedSession));
            }
            
            renderWorkout();
        };

        // Program-level mode store (Myo-rep / Drop Set). Keyed by DB-original exercise name so
        // it propagates to the corresponding day across every week, exactly like programSwaps.
        function setProgramMode(originalName, modeObj) {
            if (!originalName) return;
            const storeKey = `programModes_${currentProgram}`;
            const modes = safeParse(storeKey, {});
            if (modeObj) modes[originalName] = modeObj;
            else delete modes[originalName];
            localStorage.setItem(storeKey, JSON.stringify(modes));
            renderWorkout();
        }

        window.toggleMyoRep = function(exIndex) {
            const key = getWorkoutKey();
            const exercises = getActiveExercises(currentProgram, selectedWeek, selectedDay, key);
            const ex = exercises[exIndex];
            if (!ex) return;
            const origName = ex._originalName || ex.name;
            const modes = safeParse(`programModes_${currentProgram}`, {});

            if (ex._mode === 'myo') {
                // Turn OFF — reverts to DB blocks on the corresponding day of every week.
                // A mode preset by the program needs an explicit 'off' to stay off.
                setProgramMode(origName, ex.mode ? { type: 'off' } : null);
                return;
            }
            // Legacy notes-based Myo-rep (e.g. created via Add Exercise) — turn off the old way
            if (ex._mode !== 'myo' && (ex.notes || '').toLowerCase().includes('myo') && !modes[origName]) {
                let newNotes = (ex.notes || '').replace(/myo-rep/gi, '').replace(/\bmyo\b/gi, '').replace(/\(myo\)/gi, '').trim() || null;
                const firstWork = ex.blocks.find(b => b.type === 'work') || { reps: 10, targetRpe: 8 };
                applyMyoChange(exIndex, newNotes, [{ type: 'work', sets: 3, reps: firstWork.reps || 10, targetRpe: firstWork.targetRpe || null }]);
                return;
            }
            // Turn ON via modal
            window.myoTargetName = origName;
            const firstWork = ex.blocks.find(b => b.type === 'work' || b.type === 'top') || ex.blocks[0] || { reps: 12 };
            const actReps = firstWork.reps || 12;
            document.getElementById('myo-act-reps').value = actReps;
            document.getElementById('myo-act-sets').value = 1;
            document.getElementById('myo-back-sets').value = 4;
            document.getElementById('myo-back-reps').value = Math.max(3, Math.floor(actReps / 2));
            document.getElementById('myo-setup-modal').style.display = 'flex';
        };

        window.submitMyoRep = function() {
            const actReps = parseInt(document.getElementById('myo-act-reps').value) || 12;
            const actSets = Math.max(1, parseInt(document.getElementById('myo-act-sets').value) || 1);
            const backSets = parseInt(document.getElementById('myo-back-sets').value) || 4;
            const backReps = parseInt(document.getElementById('myo-back-reps').value) || Math.max(3, Math.floor(actReps / 2));
            setProgramMode(window.myoTargetName, { type: 'myo', actReps, actSets, backSets, backReps });
            document.getElementById('myo-setup-modal').style.display = 'none';
        };

        window.toggleDropset = function(exIndex) {
            const key = getWorkoutKey();
            const exercises = getActiveExercises(currentProgram, selectedWeek, selectedDay, key);
            const ex = exercises[exIndex];
            if (!ex) return;
            const origName = ex._originalName || ex.name;
            const modes = safeParse(`programModes_${currentProgram}`, {});

            if (ex._mode === 'dropset') {
                setProgramMode(origName, ex.mode ? { type: 'off' } : null);
                return;
            }
            window.dropTargetName = origName;
            const firstWork = ex.blocks.find(b => b.type === 'work' || b.type === 'top') || ex.blocks[0] || { reps: 6 };
            document.getElementById('drop-act-reps').value = firstWork.reps || 6;
            document.getElementById('drop-act-sets').value = 1;
            document.getElementById('drop-count').value = 2;
            document.getElementById('drop-strip-pct').value = 20;
            document.getElementById('drop-setup-modal').style.display = 'flex';
        };

        window.submitDropset = function() {
            const actReps = parseInt(document.getElementById('drop-act-reps').value) || 6;
            const actSets = Math.max(1, parseInt(document.getElementById('drop-act-sets').value) || 1);
            const drops = Math.max(1, parseInt(document.getElementById('drop-count').value) || 2);
            const stripPct = Math.max(1, Math.min(90, parseInt(document.getElementById('drop-strip-pct').value) || 20));
            setProgramMode(window.dropTargetName, { type: 'dropset', actReps, actSets, drops, stripPct });
            document.getElementById('drop-setup-modal').style.display = 'none';
        };

        function applyMyoChange(exIndex, newNotes, newBlocks) {
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            const key = getWorkoutKey();
            let savedSession = safeParse(key, {});

            if (isCustomProgram && db[currentProgram] && db[currentProgram].weeks[selectedWeek] && db[currentProgram].weeks[selectedWeek][selectedDay] && db[currentProgram].weeks[selectedWeek][selectedDay][exIndex]) {
                const dbEx = db[currentProgram].weeks[selectedWeek][selectedDay][exIndex];
                dbEx.notes = newNotes;
                dbEx.blocks = newBlocks;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                if (!savedSession.modifiedNotes) savedSession.modifiedNotes = {};
                if (!savedSession.modifiedExBlocks) savedSession.modifiedExBlocks = {};

                savedSession.modifiedNotes[exIndex] = newNotes;
                savedSession.modifiedExBlocks[exIndex] = newBlocks;
                localStorage.setItem(key, JSON.stringify(savedSession));
            }

            renderWorkout();
        }
        window.openReorderModal = function() {
            const key = getWorkoutKey();
            const savedSession = safeParse(key, {});
            let exercises = getActiveExercises(currentProgram, selectedWeek, selectedDay, key);
            
            let displayExercises = exercises.map((ex, origIdx) => ({ ...ex, origIdx }));
            if (savedSession.customOrder) {
                let orderMap = new Map();
                savedSession.customOrder.forEach((origIdx, pos) => orderMap.set(origIdx, pos));
                displayExercises.sort((a, b) => {
                    let posA = orderMap.has(a.origIdx) ? orderMap.get(a.origIdx) : 999 + a.origIdx;
                    let posB = orderMap.has(b.origIdx) ? orderMap.get(b.origIdx) : 999 + b.origIdx;
                    return posA - posB;
                });
            }

            const listContainer = document.getElementById('reorder-list');
            let html = '';
            
            displayExercises.forEach(ex => {
                if (ex.isDeleted) return;
                html += `
                <div class="reorder-item" data-origidx="${ex.origIdx}">
                    <span style="flex: 1; pointer-events: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-right: 10px;">${escapeHtml(ex.name)}</span>
                    <div class="drag-handle">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
                    </div>
                </div>`;
            });
            
            listContainer.innerHTML = html;
            document.getElementById('reorder-modal').style.display = 'flex';
            setupReorderDrag();
        };

        window.saveReorder = function() {
            const listContainer = document.getElementById('reorder-list');
            const items = listContainer.querySelectorAll('.reorder-item');
            let newOrder = [];
            
            items.forEach(item => {
                newOrder.push(parseInt(item.dataset.origidx));
            });
            
            const key = getWorkoutKey();
            let savedSession = safeParse(key, {});
            savedSession.customOrder = newOrder;
            localStorage.setItem(key, JSON.stringify(savedSession));
            
            document.getElementById('reorder-modal').style.display = 'none';
            renderWorkout();
        };

        function setupReorderDrag() {
            const list = document.getElementById('reorder-list');
            if(!list) return;

            if (window.onReorderMoveHandler) {
                document.removeEventListener('mousemove', window.onReorderMoveHandler);
                document.removeEventListener('mouseup', window.onReorderEndHandler);
                document.removeEventListener('touchmove', window.onReorderMoveHandler);
                document.removeEventListener('touchend', window.onReorderEndHandler);
            }

            let draggingEle = null;
            let placeholder = null;
            let startY = 0;
            let offsetTop = 0;

            const onStart = (e) => {
                if (!e.target.closest('.drag-handle')) return;
                draggingEle = e.target.closest('.reorder-item');
                
                const rect = draggingEle.getBoundingClientRect();
                const listRect = list.getBoundingClientRect();
                
                startY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                // Calculate position relative to the scrollable container
                offsetTop = rect.top - listRect.top + list.scrollTop;
                
                // 1. Create a perfectly sized invisible placeholder to hold the layout open
                placeholder = document.createElement('div');
                placeholder.className = 'reorder-item';
                placeholder.style.visibility = 'hidden';
                placeholder.style.height = rect.height + 'px';
                placeholder.style.margin = '0 0 8px 0'; // Matches CSS margin
                
                // 2. Insert placeholder exactly where the item started
                list.insertBefore(placeholder, draggingEle);
                
                // 3. Float the dragging element above everything else
                // We don't use the hollow class, instead we manually lift it with a shadow
                draggingEle.style.position = 'absolute';
                draggingEle.style.top = offsetTop + 'px';
                draggingEle.style.left = '0px'; 
                draggingEle.style.margin = '0';
                draggingEle.style.width = '100%';
                draggingEle.style.boxSizing = 'border-box';
                draggingEle.style.zIndex = '1000';
                draggingEle.style.background = 'var(--card)';
                draggingEle.style.borderColor = 'var(--accent)';
                draggingEle.style.boxShadow = '0 10px 25px rgba(0,0,0,0.8)';
                
                // Lock the parent container relative so the floating item stays inside
                list.style.position = 'relative';

                if (e.cancelable) e.preventDefault();
            };

            window.onReorderMoveHandler = (e) => {
                if (!draggingEle) return;
                if (e.cancelable) e.preventDefault();
                
                const clientY = e.type.includes('mouse') ? e.clientY : e.touches[0].clientY;
                const diffY = clientY - startY;
                
                // Move the floating element
                draggingEle.style.transform = `translateY(${diffY}px)`;
                
                // Temporarily hide the floating item to see what our finger is hovering over
                draggingEle.style.visibility = 'hidden';
                const target = document.elementFromPoint(e.type.includes('mouse') ? e.clientX : e.touches[0].clientX, clientY);
                draggingEle.style.visibility = 'visible';
                
                if (!target) return;
                const targetItem = target.closest('.reorder-item');
                
                // If we cross halfway over another item, physically swap the placeholder's DOM location!
                if (targetItem && targetItem !== draggingEle && targetItem !== placeholder) {
                    const targetRect = targetItem.getBoundingClientRect();
                    const mid = targetRect.top + targetRect.height / 2;
                    if (clientY < mid) {
                        list.insertBefore(placeholder, targetItem);
                    } else {
                        list.insertBefore(placeholder, targetItem.nextSibling);
                    }
                }
            };

            window.onReorderEndHandler = () => {
                if (!draggingEle) return;
                
                // 4. Snap the floating element permanently into the placeholder's location
                list.insertBefore(draggingEle, placeholder);
                placeholder.remove();
                
                // 5. Clean up all inline styles so the DOM returns to normal
                draggingEle.style.position = '';
                draggingEle.style.top = '';
                draggingEle.style.left = '';
                draggingEle.style.margin = '';
                draggingEle.style.width = '';
                draggingEle.style.boxSizing = '';
                draggingEle.style.zIndex = '';
                draggingEle.style.transform = '';
                draggingEle.style.background = '';
                draggingEle.style.borderColor = '';
                draggingEle.style.boxShadow = '';
                
                draggingEle = null;
                placeholder = null;
            };

            list.addEventListener('touchstart', onStart, {passive: false});
            list.addEventListener('mousedown', onStart);
            
            document.addEventListener('touchmove', window.onReorderMoveHandler, {passive: false});
            document.addEventListener('touchend', window.onReorderEndHandler);
            document.addEventListener('mousemove', window.onReorderMoveHandler, {passive: false});
            document.addEventListener('mouseup', window.onReorderEndHandler);
        }

        window.toggleCoachNote = function(exIndex, btn) {
            const key = coachNoteKey(exIndex);
            const open = !openCoachNotes.has(key);
            if (open) openCoachNotes.add(key); else openCoachNotes.delete(key);
            btn.parentNode.classList.toggle('open', open);
            btn.setAttribute('aria-expanded', open);
        };

        window.openNoteModal = function(exIndex, currentNote) {
            window.noteTargetExIndex = exIndex;
            document.getElementById('edit-note-text').value = currentNote && currentNote !== 'undefined' ? currentNote : '';
            document.getElementById('edit-note-modal').style.display = 'flex';
        };

        window.submitEditNote = function() {
            const newNote = document.getElementById('edit-note-text').value.trim();
            const exIndex = window.noteTargetExIndex;
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            
            if (isCustomProgram) {
                db[currentProgram].weeks[selectedWeek][selectedDay][exIndex].notes = newNote;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                const key = getWorkoutKey();
                let savedSession = safeParse(key, {});
                if (!savedSession.modifiedNotes) savedSession.modifiedNotes = {};
                savedSession.modifiedNotes[exIndex] = newNote;
                localStorage.setItem(key, JSON.stringify(savedSession));
            }
            
            document.getElementById('edit-note-modal').style.display = 'none';
            renderWorkout();
        };

        window.openHistoryOverlay = function(exName) {
            document.getElementById('history-overlay-title').innerText = exName;
            const content = document.getElementById('history-overlay-content');
            
            // Same source and order as the "Last time" line (newest first). The legacy
            // localStorage copy was stale, so the sheet could disagree with the card.
            const foundSessions = [];
            const overlayTarget = normalizeExName(exName);
            for (const log of (workoutHistoryCache || [])) {
                const sets = (log.details || []).filter(e => normalizeExName(e.name) === overlayTarget)
                    .flatMap(m => m.sets || []).filter(st => !st.isTargetSet);
                if (sets.length) foundSessions.push({ date: log.date, top: Math.max(...sets.map(st => Number(st.load) || 0)), sets });
                if (foundSessions.length >= 3) break;
            }

            const u = unitSuffix();
            if (foundSessions.length === 0) {
                content.innerHTML = '<p class="ex-hist-empty">No previous logs found for this exercise.</p>';
            } else {
                // Surfaces and ink come from the theme vars so the sheet follows light mode.
                content.innerHTML = foundSessions.map(session => `
                    <div class="ex-hist-session">
                        <div class="ex-hist-head">
                            <span class="ex-hist-date">${escapeHtml(session.date || '')}</span>
                            <span class="ex-hist-top">${session.top > 0 ? `Top: ${kgDisp(session.top)} ${u}` : ''}</span>
                        </div>
                        ${session.sets.map((st, i) => {
                            const load = Number(st.load) || 0;
                            const rpe = st.rpe ? ` <span class="ex-hist-rpe">@${escapeHtml(String(st.rpe))}</span>` : '';
                            return `<div class="ex-hist-set"><span>Set ${i + 1}</span><b>${load !== 0 ? `${kgDisp(load)} ${u} × ` : ''}${escapeHtml(String(st.reps ?? ''))}${load !== 0 ? '' : ' reps'}${rpe}</b></div>`;
                        }).join('')}
                    </div>`).join('');
            }

            const overlay = document.getElementById('history-overlay');
            overlay.style.display = 'flex';
            // Slight delay allows the CSS transition to fire smoothly
            setTimeout(() => overlay.classList.add('open'), 10);
        };

        window.closeHistoryOverlay = function() {
            const overlay = document.getElementById('history-overlay');
            overlay.classList.remove('open');
            setTimeout(() => overlay.style.display = 'none', 300);
        };
        // --- GYM INVENTORY ENGINE ---
        // Plates and bar are kept per unit: a kilo gym and a pound gym do not share an
        // inventory. Everything in this block is in the lifter's unit; platesPerSide()
        // takes kg and converts. `s` on a pound plate is the kilo plate it is DRAWN like.
        const DEFAULT_PLATES_KG = [
            {w: 25, c: '#ef4444', t: '#fff', active: true},
            {w: 20, c: '#3b82f6', t: '#fff', active: true},
            {w: 15, c: '#eab308', t: '#000', active: true},
            {w: 10, c: '#22c55e', t: '#fff', active: true},
            {w: 5, c: '#f4f4f5', t: '#000', active: true},
            {w: 2.5, c: '#27272a', t: '#fff', active: true},
            {w: 1.25, c: '#52525b', t: '#fff', active: true}
        ];
        const DEFAULT_PLATES_LB = [
            {w: 45, s: 20, c: '#3b82f6', t: '#fff', active: true},
            {w: 35, s: 15, c: '#eab308', t: '#000', active: true},
            {w: 25, s: 10, c: '#22c55e', t: '#fff', active: true},
            {w: 10, s: 2.5, c: '#f4f4f5', t: '#000', active: true},
            {w: 5, s: 2.5, c: '#27272a', t: '#fff', active: true},
            {w: 2.5, s: 1.25, c: '#52525b', t: '#fff', active: true}
        ];
        function plateInventoryKey() { return isLbs() ? 'gymPlateInventoryLb' : 'gymPlateInventory'; }
        function barbellKey() { return isLbs() ? 'gymBarbellWeightLb' : 'gymBarbellWeight'; }
        function plateSize(p) { return p.s || p.w; }

        function getActivePlates() {
            let saved = safeParse(plateInventoryKey(), null);
            if (!saved) {
                saved = JSON.parse(JSON.stringify(isLbs() ? DEFAULT_PLATES_LB : DEFAULT_PLATES_KG));
                localStorage.setItem(plateInventoryKey(), JSON.stringify(saved));
            }
            return saved;
        }

        function getBarbellWeight() {
            return parseFloat(localStorage.getItem(barbellKey())) || (isLbs() ? 45 : 20);
        }
        function barbellKg() {
            return isLbs() ? getBarbellWeight() / LB_PER_KG : getBarbellWeight();
        }

        window.updateBarbellWeight = function(val) {
            let w = parseFloat(val);
            if (!isNaN(w) && w >= 0) {
                localStorage.setItem(barbellKey(), w);
            }
        };

        window.openPlateSettings = function(e) {
            e.stopPropagation();
            
            // Force the balloon to close immediately so it doesn't overlap the modal
            const balloon = document.getElementById('plate-balloon');
            if (balloon) {
                balloon.style.display = 'none';
                balloon.dataset.activeInput = '';
            }

            const plates = getActivePlates();
            
            // Set the barbell input to your saved value
            const barInput = document.getElementById('settings-bar-weight');
            if (barInput) barInput.value = getBarbellWeight();
            const barUnit = document.getElementById('settings-bar-unit');
            if (barUnit) barUnit.textContent = unitSuffix();

            const container = document.getElementById('plate-toggles-container');
            container.innerHTML = plates.map((p, i) => `
                <div style="display: flex; justify-content: space-between; align-items: center; background: var(--input-bg); padding: 10px 15px; border-radius: 8px; border: 1px solid var(--border);">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div class="plate-block" style="background: ${p.c}; color: ${p.t}; width: 28px; text-align: center; font-size: 12px;">${p.w}</div>
                        <span style="font-weight: 700; color: var(--text-main); font-size: 14px;">${unitSuffix()} plate</span>
                    </div>
                    <input type="checkbox" ${p.active ? 'checked' : ''} onchange="togglePlateInventory(${i}, this.checked)" style="width: 20px; height: 20px; accent-color: var(--accent); cursor: pointer;">
                </div>
            `).join('');
            
            document.getElementById('plate-settings-modal').style.display = 'flex';
        };

        window.togglePlateInventory = function(idx, isActive) {
            let plates = getActivePlates();
            plates[idx].active = isActive;
            localStorage.setItem(plateInventoryKey(), JSON.stringify(plates));
        };

        window.closePlateSettings = function() {
            document.getElementById('plate-settings-modal').style.display = 'none';
            // Force close the balloon so it recalculates fresh on next tap
            const balloon = document.getElementById('plate-balloon');
            if (balloon) { balloon.style.display = 'none'; balloon.dataset.activeInput = ''; }
        };
        // --- PLATE STRIP: per-side loading shown as a colour bar under each barbell load ---
        // Same greedy breakdown as the balloon below. Load values are also written by code
        // (e1RM cascade, toggleCheck), which fires no input event, so a delegated click
        // listener repaints on the next tick as well.
        // Without an exercise name this is the barbell (the Home hero).
        function platesPerSide(weightKg, exName) {
            const weight = isLbs() ? Math.round(weightKg * LB_PER_KG * 10) / 10 : weightKg;
            return plateBreakdown(weight, plateLoading(exName)).plates;
        }
        // How a lift is loaded with plates, in the lifter's unit: the barbell (bar from the
        // gym settings, two sides), a plate-loaded machine or specialty bar ('plate': its own
        // empty weight, two sides) or a landmine ('plate1': empty weight, ONE side).
        // null = not plate-loaded (dumbbells, cable, bodyweight).
        const PLATE_SIDES = { bb: 2, plate: 2, plate1: 1 };
        function isPlateMode(mode) { return Object.hasOwn(PLATE_SIDES, mode); }
        function plateLoading(exName) {
            const mode = exName ? getEquipmentMode(exName) : 'bb';
            if (!isPlateMode(mode)) return null;
            const baseKg = mode === 'bb' ? barbellKg() : getEquipmentBaseKg(exName);
            const base = mode === 'bb' ? getBarbellWeight()
                : (isLbs() ? Math.round(baseKg * LB_PER_KG * 10) / 10 : baseKg);
            return { mode, sides: PLATE_SIDES[mode], base, baseSet: mode === 'bb' || hasEquipmentBase(exName) };
        }
        // Greedy breakdown of a load (lifter's unit) into plates for ONE loaded side.
        // `rest` is what the inventory cannot make.
        function plateBreakdown(weight, cfg) {
            if (!cfg || !(weight > cfg.base)) return { plates: [], rest: 0 };
            let perSide = Math.round(((weight - cfg.base) / cfg.sides) * 100) / 100;
            const plates = [];
            for (const p of getActivePlates().filter(p => p.active).sort((a, b) => b.w - a.w)) {
                while (perSide >= p.w) { plates.push(p); perSide = Math.round((perSide - p.w) * 100) / 100; }
            }
            return { plates, rest: perSide };
        }
        function paintPlateStrips(root) {
            (root || document).querySelectorAll('.plate-strip').forEach(strip => {
                const input = document.getElementById(strip.dataset.load);
                const w = loadFieldKg(input);
                const exName = input ? input.dataset.exname : '';
                const cfg = plateLoading(exName);
                const key = isNaN(w) || !cfg ? '' : `${getUnit()}${w}|${cfg.mode}|${cfg.base}`;
                if (strip.dataset.painted === key) return;
                strip.dataset.painted = key;
                strip.innerHTML = isNaN(w) ? '' : platesPerSide(w, exName).map(p =>
                    `<i style="flex:0 0 ${(p.w / (isLbs() ? 2.65 : 1.2)).toFixed(2)}%;background:${p.c}"></i>`).join('');
            });
        }
        document.addEventListener('input', e => {
            if (e.target.matches && e.target.matches('.main-load, .acc-load')) paintPlateStrips();
        });
        document.addEventListener('click', () => setTimeout(paintPlateStrips, 0));

        // --- NEW: PLATE CALCULATOR ENGINE ---
        window.togglePlateBalloon = function(e, loadInputId) {
            e.stopPropagation();
            const balloon = document.getElementById('plate-balloon');
            const input = document.getElementById(loadInputId);
            
            // Toggle off if tapping the same active button
            if (balloon.dataset.activeInput === loadInputId && balloon.style.display === 'flex') {
                balloon.style.display = 'none';
                balloon.dataset.activeInput = '';
                return;
            }

            if (!input) return;
            const exName = input.dataset.exname || '';
            const cfg = plateLoading(exName) || plateLoading();
            const u = unitSuffix();
            const gear = `<div style="position: absolute; top: 6px; right: 8px; padding: 4px; cursor: pointer; color: var(--text-muted); font-size: 14px; z-index: 10;" onclick="openPlateSettings(event)" title="Settings">⚙️</div>`;
            // Machines and landmines: say what the empty weight is, or that it is not set.
            const baseLine = cfg.mode === 'bb' ? '' : cfg.baseSet
                ? `<div style="font-size: 11px; color: var(--text-muted); font-weight: 700;">Empty ${cfg.base} ${u}${cfg.sides === 1 ? ', one side' : ''}</div>`
                : `<div style="font-size: 11px; color: var(--accent); font-weight: 700;">Empty weight not set: counted as 0</div>`;

            const weight = parseFloat(input.value);
            if (!(weight > 0) && cfg.mode === 'bb') return;

            let html = '';
            let barWeight = cfg.base;
            
            if (!(weight > 0)) {
                html = `${gear}<div style="font-weight: 800; color: var(--accent); font-size: 14px; margin-top: 6px;">Enter a load</div>${baseLine}`;
            } else if (weight < barWeight) {
                html = `${gear}<div style="font-weight: 800; color: var(--accent); font-size: 14px; margin-top: 6px;">${weight} ${u}</div>
                        <div style="font-size: 11px; color: var(--text-muted); font-weight: 700;">${cfg.mode === 'bb' ? 'Dumbbell / Plate' : `Below the empty ${cfg.base} ${u}`}</div>`;
            } else if (weight === barWeight) {
                html = `${gear}<div style="font-weight: 800; color: var(--accent); font-size: 14px; margin-top: 6px;">${cfg.mode === 'bb' ? 'Empty Bar' : 'No plates'}</div>
                        <div style="font-size: 11px; color: var(--text-muted); font-weight: 700;">${barWeight} ${u}</div>`;
            } else {
                const { plates, rest } = plateBreakdown(weight, cfg);
                let perSide = rest;
                const heading = cfg.mode === 'bb' ? `Per side (${barWeight} ${u} bar)`
                    : cfg.sides === 1 ? `On the loaded end (${barWeight} ${u} empty)` : `Per side (${barWeight} ${u} empty)`;
                
                html = `${gear}
                        <div style="font-size: 10px; color: var(--text-muted); margin-bottom: -10px; font-weight: 800; text-transform: uppercase; padding-right: 15px; text-align: center;">${heading}</div>
                        
                        <div style="display: flex; align-items: center; justify-content: flex-start; max-width: 100%; overflow-x: auto; padding: 25px 5px; scrollbar-width: none;">
                            <div style="width: 14px; height: 10px; background: #52525b; border-radius: 2px 0 0 2px; flex-shrink: 0;"></div>
                            <div style="width: 7px; height: 28px; background: #a1a1aa; border-radius: 2px; flex-shrink: 0; box-shadow: inset 2px 0 4px rgba(0,0,0,0.3); z-index: 2;"></div>
                            <div style="display: flex; align-items: center; height: 10px; background: #71717a; border-radius: 0 4px 4px 0; padding-left: 1px; padding-right: 15px; min-width: 25px;">`;
                
                // Draw dynamic plates!
                plates.forEach((p, i) => {
                    const sz = plateSize(p);
                    let h = sz >= 20 ? 54 : sz >= 15 ? 46 : sz >= 10 ? 36 : sz >= 5 ? 26 : sz >= 2.5 ? 20 : 16;
                    let w = sz >= 10 ? 14 : 10;
                    let f = sz >= 10 ? 9 : 8;
                    html += `<div class="plate-anim" style="animation-delay: ${i * 60}ms; width: ${w}px; height: ${h}px; background: ${p.c}; border-radius: 2px; border: 1px solid rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; margin-right: 1px; flex-shrink: 0; box-shadow: inset -1px 0 3px rgba(0,0,0,0.3); z-index: 3;">
                                <span style="font-size: ${f}px; font-weight: 800; color: ${p.t}; transform: rotate(-90deg); letter-spacing: -0.5px;">${p.w}</span>
                             </div>`;
                });
                
                if (perSide > 0.01) {
                    html += `<div style="margin-left: 8px; font-size: 11px; color: var(--text-muted); font-weight: 700; white-space: nowrap;">+${parseFloat(perSide.toFixed(2))} ${u}</div>`;
                }
                
                html += `   </div>
                        </div>${cfg.baseSet ? '' : baseLine}`;
            }

            balloon.innerHTML = html;
            balloon.dataset.activeInput = loadInputId;
            balloon.style.display = 'flex';
            balloon.style.animation = 'none';
            balloon.offsetHeight; // reflow trigger to re-fire animation
            balloon.style.animation = '';

            // Smart Positioning (Centers directly above the button you clicked)
            const rect = e.currentTarget.getBoundingClientRect();
            const top = rect.top + window.scrollY - balloon.offsetHeight - 14;
            const left = rect.left + window.scrollX + (rect.width / 2);

            balloon.style.top = `${top}px`;
            balloon.style.left = `${left}px`;
        };

        // Close balloon when clicking anywhere else on the screen
        document.addEventListener('click', (e) => {
            const balloon = document.getElementById('plate-balloon');
            if (balloon && !e.target.closest('.plate-btn')) {
                balloon.style.display = 'none';
                balloon.dataset.activeInput = '';
            }
        });
        // ------------------------------------

        window.addSetToBlock = function(exIndex, bIndex) {
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            const key = getWorkoutKey();
            const exercise = getActiveExercises(currentProgram, selectedWeek, selectedDay, key)[exIndex];
            if (!exercise || !exercise.blocks[bIndex]) return;
            if (isCustomProgram && !exercise._mode) {
                db[currentProgram].weeks[selectedWeek][selectedDay][exIndex].blocks[bIndex].sets++;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                let savedSession = safeParse(key, {});
                if (!savedSession.modifiedBlocks) savedSession.modifiedBlocks = {};
                
                const bKey = `${exIndex}_${bIndex}`;
                const currentSets = exercise.blocks[bIndex].sets;
                
                savedSession.modifiedBlocks[bKey] = currentSets + 1;
                localStorage.setItem(key, JSON.stringify(savedSession));
            }
            renderWorkout();
        };

        window.deleteSetFromBlock = function(exIndex, bIndex, setNum) {

            const key = getWorkoutKey();
            let savedSession = safeParse(key, {});
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            const exercise = getActiveExercises(currentProgram, selectedWeek, selectedDay, key)[exIndex];
            if (!exercise || !exercise.blocks[bIndex]) return;
            const currentSets = exercise.blocks[bIndex].sets;
            const editTemplate = isCustomProgram && !exercise._mode;
            if (setNum < 1 || setNum > currentSets) return;

            if (currentSets <= 1) {
                // Deleting the only set of a block removes the whole block. If it is the
                // exercise's last remaining block, remove the entire exercise instead.
                const liveBlocks = exercise.blocks.filter(b => !b._deleted).length;
                if (liveBlocks <= 1) {
                    deleteCustomExercise(exIndex);
                    return;
                }
                if (editTemplate) {
                    db[currentProgram].weeks[selectedWeek][selectedDay][exIndex].blocks.splice(bIndex, 1);
                    savedSession = reindexSessionAfterDelete(savedSession, exIndex, bIndex);
                    const customProgs = safeParse('customPrograms', {});
                    if (customProgs[currentProgram]) {
                        customProgs[currentProgram] = db[currentProgram];
                        localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                    }
                } else {
                    Object.keys(savedSession).forEach(field => {
                        if (field.startsWith(`ex-${exIndex}_b${bIndex}_`) || field.startsWith(`extras_${exIndex}_${bIndex}_`)) delete savedSession[field];
                    });
                    if (!savedSession.deletedBlocks) savedSession.deletedBlocks = [];
                    savedSession.deletedBlocks.push(`${exIndex}_${bIndex}`);
                    if (savedSession.modifiedBlocks) delete savedSession.modifiedBlocks[`${exIndex}_${bIndex}`];
                }
                localStorage.setItem(key, JSON.stringify(savedSession));
                renderWorkout();
                return;
            }

            savedSession = reindexSessionAfterDelete(savedSession, exIndex, bIndex, setNum);

            if (editTemplate) {
                db[currentProgram].weeks[selectedWeek][selectedDay][exIndex].blocks[bIndex].sets--;
                const customProgs = safeParse('customPrograms', {});
                if (customProgs[currentProgram]) {
                    customProgs[currentProgram] = db[currentProgram];
                    localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                }
            } else {
                const bKey = `${exIndex}_${bIndex}`;
                if (!savedSession.modifiedBlocks) savedSession.modifiedBlocks = {};
                savedSession.modifiedBlocks[bKey] = currentSets - 1;
            }
            
            localStorage.setItem(key, JSON.stringify(savedSession));
            renderWorkout();
        };

        // --- EXERCISE TIMER (time-based blocks) ---
        window.exTimerState = window.exTimerState || {};

        const EX_TIMER_PLAY_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
        const EX_TIMER_PAUSE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
        const EX_TIMER_CHECK_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

        window.toggleExTimer = function(rowId, targetSec) {
            if (!window.exTimerState[rowId]) {
                window.exTimerState[rowId] = { startMs: null, running: false, done: false, targetSec, pausedElapsed: 0 };
            }
            const state = window.exTimerState[rowId];
            state.targetSec = targetSec;
            if (state.done) return;

            if (state.running) {
                clearInterval(state.interval);
                state.interval = null;
                state.running = false;
                state.pausedElapsed = state.startMs != null ? Math.floor((Date.now() - state.startMs) / 1000) : 0;
                const btn = document.getElementById(`ex-timer-btn-${rowId}`);
                if (btn) btn.innerHTML = EX_TIMER_PLAY_SVG;
            } else {
                state.startMs = Date.now() - (state.pausedElapsed || 0) * 1000;
                state.running = true;
                const btn = document.getElementById(`ex-timer-btn-${rowId}`);
                if (btn) btn.innerHTML = EX_TIMER_PAUSE_SVG;

                state.interval = setInterval(() => {
                    const dispEl = document.getElementById(`ex-timer-disp-${rowId}`);
                    const btnEl = document.getElementById(`ex-timer-btn-${rowId}`);
                    if (!state.running) { clearInterval(state.interval); state.interval = null; return; }
                    const elapsed = Math.floor((Date.now() - state.startMs) / 1000);
                    const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
                    const ss = String(elapsed % 60).padStart(2, '0');
                    if (dispEl) dispEl.textContent = `${mm}:${ss}`;
                    if (btnEl && !state.done) btnEl.innerHTML = EX_TIMER_PAUSE_SVG;

                    if (elapsed >= state.targetSec && !state.done) {
                        state.done = true;
                        state.running = false;
                        clearInterval(state.interval);
                        state.interval = null;
                        playBeep();
                        if (btnEl) { btnEl.innerHTML = EX_TIMER_CHECK_SVG; btnEl.classList.add('done'); btnEl.disabled = true; }
                        const checkEl = document.getElementById(`${rowId}_check`);
                        if (checkEl && !checkEl.classList.contains('checked')) checkEl.click();
                    }
                }, 500);
            }
        };

        window.stopExTimer = function(rowId) {
            const state = window.exTimerState && window.exTimerState[rowId];
            if (!state) return;
            if (state.interval) { clearInterval(state.interval); state.interval = null; }
            state.running = false;
            state.done = true;
            const btn = document.getElementById(`ex-timer-btn-${rowId}`);
            if (btn) { btn.innerHTML = EX_TIMER_CHECK_SVG; btn.classList.add('done'); btn.disabled = true; }
        };

        window.editExTimerTarget = async function(rowId, currentMin) {
            const input = await askValue({ title: 'Target time', value: String(currentMin ?? ''), suffix: 'min', placeholder: '0' });
            if (input === null) return;
            const mins = parseFloat(input);
            if (isNaN(mins) || mins <= 0) return;
            const workoutKey = getWorkoutKey();
            let savedSession = safeParse(workoutKey, {});
            savedSession[`${rowId}_duration`] = mins;
            localStorage.setItem(workoutKey, JSON.stringify(savedSession));
            // Reset any existing timer state so it starts fresh with the new target
            if (window.exTimerState && window.exTimerState[rowId]) {
                const s = window.exTimerState[rowId];
                if (s.interval) clearInterval(s.interval);
                delete window.exTimerState[rowId];
            }
            renderWorkout();
        };

        // --- REST TIMER BEEP (Web Audio, audio-focus safe) ---
        // An <audio> element on Android asks the OS for MEDIA audio focus. That ducks
        // whatever the user is listening to, and because the element stays "a player"
        // the duck often never lifts (the bug: Spotify stays quiet until another timer
        // runs out). A short Web Audio tone from a context we explicitly suspend the
        // moment it has finished releases focus deterministically, so music comes back
        // up on its own. Do NOT go back to new Audio()/ding.mp3.
        // Silent mode: localStorage 'timerSoundEnabled' === 'false' → notification +
        // vibration only (Settings ▸ Timer Sound).
        let beepCtx = null;
        let beepUnlocked = false;
        let beepParkTimer = null;

        function timerSoundOn() { return localStorage.getItem('timerSoundEnabled') !== 'false'; }

        function getBeepCtx() {
            if (!beepCtx) {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return null;
                try { beepCtx = new AC({ latencyHint: 'interactive' }); } catch (e) { return null; }
            }
            return beepCtx;
        }

        // Park the context: a suspended context holds no audio focus.
        function parkBeepCtx() {
            if (beepCtx && beepCtx.state === 'running') { try { beepCtx.suspend(); } catch (e) {} }
        }

        // Autoplay policy: the context must be resumed once inside a real user gesture.
        // We resume, then immediately park it again so it isn't holding focus all session.
        function unlockBeep() {
            if (beepUnlocked || !timerSoundOn()) return;
            const ctx = getBeepCtx();
            if (!ctx) return;
            ctx.resume().then(() => { beepUnlocked = true; parkBeepCtx(); }).catch(() => {});
        }
        document.addEventListener('pointerdown', unlockBeep, true);

        // Audio Session hint (Safari 16.4+, newer Chromium). 'ambient' = mix with other
        // audio without ducking it, which is exactly what a gym timer ding wants.
        // ('transient' — the previous value — is the spec's *duck others* mode.)
        try {
            if ('audioSession' in navigator) navigator.audioSession.type = 'ambient';
        } catch (e) {}

        function playBeep() {
            if (!timerSoundOn()) return;
            const ctx = getBeepCtx();
            if (!ctx) return;

            const fire = () => {
                try {
                    beepUnlocked = true;
                    const t0 = ctx.currentTime + 0.02;
                    const pip = (freq, at, dur) => {
                        const osc = ctx.createOscillator();
                        const g = ctx.createGain();
                        osc.type = 'sine';
                        osc.frequency.value = freq;
                        g.gain.setValueAtTime(0.0001, t0 + at);
                        g.gain.exponentialRampToValueAtTime(0.55, t0 + at + 0.015);
                        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
                        osc.connect(g); g.connect(ctx.destination);
                        osc.start(t0 + at);
                        osc.stop(t0 + at + dur + 0.02);
                    };
                    pip(880, 0, 0.18);      // A5
                    pip(1318.5, 0.22, 0.26); // E6
                    // Hand audio focus back as soon as the tone is done.
                    clearTimeout(beepParkTimer);
                    beepParkTimer = setTimeout(parkBeepCtx, 800);
                } catch (e) { console.log('Beep failed:', e); }
            };

            if (ctx.state === 'running') fire();
            else ctx.resume().then(fire).catch(e => console.log('Audio resume blocked:', e));
        }

        // --- SW-SCHEDULED TIMER ALARM ---
        // While the PWA is backgrounded Android freezes the page, so the in-page
        // timer can't beep until the app is reopened. Instead the service worker
        // schedules the "Rest Complete" notification at timer start; it fires on
        // time (with the system notification sound + vibration) even if the page
        // is frozen. The SW skips it if the app is visible when it fires.
        // navigator.serviceWorker.controller is null on the very first load after
        // install (nothing is controlling the page yet), so this silently did nothing
        // and the background alarm never armed for that first session. Fall back to
        // the active registration.
        function postToSW(msg) {
            if (!('serviceWorker' in navigator)) return;
            if (navigator.serviceWorker.controller) {
                navigator.serviceWorker.controller.postMessage(msg);
                return;
            }
            navigator.serviceWorker.ready
                .then(reg => { if (reg && reg.active) reg.active.postMessage(msg); })
                .catch(() => {});
        }

        // The SW can only hold an alarm alive for ~4.5 min. Rather than pretend,
        // it tells us and we say so — a silent missing alarm on a 10-minute rest is
        // exactly the failure you'd only notice by missing a set.
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', (event) => {
                if (event.data && event.data.action === 'timerAlarmTooLong') {
                    showErrorToast('Rest over 5 min: keep the app open for the beep');
                }
            });
        }
        function scheduleSWAlarm() {
            postToSW({ action: 'scheduleTimer', delay: timerTargetMs - Date.now() });
        }
        function cancelSWAlarm() {
            postToSW({ action: 'cancelTimer' });
        }

        // UPGRADED START TIMER
        function startTimer(seconds) {
            const banner = document.getElementById('rest-timer-banner');
            banner.classList.remove('finished');
            
            const actionBtn = document.getElementById('timer-action-btn');
            if (actionBtn) actionBtn.innerText = "Skip";
            
            timeLeft = seconds;
            timerTargetMs = Date.now() + (seconds * 1000); 
            
            updateTimerDisplay();
            banner.classList.add('active');
            document.getElementById('home-screen').classList.add('timer-active');

            // --- TRIGGER BREATHING FAB ---
            const fab = document.querySelector('.global-timer-fab');
            if (fab && seconds > 0) fab.classList.add('timer-active');

            // --- UNLOCK AUDIO (resume the context inside the user gesture, then park it) ---
            unlockBeep();

            // Backstop alarm in case the page is frozen when the timer hits 0
            scheduleSWAlarm();

            timerWorker.postMessage('stop');
            timerWorker.postMessage('start');
            
            timerWorker.onmessage = function() {
                timeLeft = Math.round((timerTargetMs - Date.now()) / 1000);
                
                // Trigger at 0, but DO NOT stop the worker so it goes negative!
                if (timeLeft <= 0 && !banner.classList.contains('finished')) {
                    playBeep(); 
                    completeTimer();
                }
                
                updateTimerDisplay();
            };
        }

        function updateTimerDisplay() {
            const absTime = Math.abs(timeLeft);
            const m = Math.floor(absTime / 60).toString().padStart(2, '0');
            const s = (absTime % 60).toString().padStart(2, '0');
            document.getElementById('timer-display').innerText = `${m}:${s}`;
        }

        function adjustTimer(seconds) {
            timerTargetMs += (seconds * 1000);
            timeLeft = Math.round((timerTargetMs - Date.now()) / 1000);

            const banner = document.getElementById('rest-timer-banner');
            if (timeLeft > 0 && banner.classList.contains('finished')) {
                banner.classList.remove('finished');
                const actionBtn = document.getElementById('timer-action-btn');
                if (actionBtn) actionBtn.innerText = "Skip";
            }
            if (timeLeft > 0) {
                scheduleSWAlarm(); // keep the SW alarm in sync with ±15s
                const fab = document.querySelector('.global-timer-fab');
                if (fab) fab.classList.add('timer-active');
            } else if (!banner.classList.contains('finished')) {
                playBeep();
                completeTimer();
            }
            updateTimerDisplay();
        }

        function closeTimer() {
            timerWorker.postMessage('stop');
            document.getElementById('rest-timer-banner').classList.remove('active');
            document.getElementById('home-screen').classList.remove('timer-active');
            
            const fab = document.querySelector('.global-timer-fab');
            if (fab) fab.classList.remove('timer-active'); // Stop Breathing
            
            clearTimeout(beepParkTimer);
            parkBeepCtx();

            // Timer dismissed — the SW alarm must not fire later
            cancelSWAlarm();

            // Clear any OS notifications
            if ('serviceWorker' in navigator) {
                navigator.serviceWorker.ready.then(function(reg) {
                    reg.getNotifications({tag: 'gomu-timer'}).then(function(notifications) {
                        notifications.forEach(n => n.close());
                    });
                });
            }
        }

        function completeTimer() {
            const banner = document.getElementById('rest-timer-banner');
            banner.classList.add('finished');
            
            const actionBtn = document.getElementById('timer-action-btn');
            if (actionBtn) actionBtn.innerText = "Dismiss";

            const fab = document.querySelector('.global-timer-fab');
            if (fab) fab.classList.remove('timer-active'); // Stop Breathing

            // Page-side completion won the race — stop the SW backstop alarm
            cancelSWAlarm();

            // --- NATIVE PWA BACKGROUND NOTIFICATION ---
            if (document.hidden && "Notification" in window && Notification.permission === "granted") {
                if ('serviceWorker' in navigator) {
                    navigator.serviceWorker.ready.then(function(reg) {
                        reg.showNotification("Bar is loaded", {
                            body: "Rest is over. Tap to resume.",
                            icon: "./assets/logo-192.png",
                            vibrate: [200, 100, 200, 100, 400],
                            tag: "gomu-timer",
                            renotify: true,
                            requireInteraction: true // Keeps the notification on screen
                        });
                    });
                }
            }

            if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);

            // Feature 4: TTS announcement of the next set.
            // Only while the page is visible — Android's TTS engine takes media audio
            // focus and speaking from a frozen/backgrounded page is the case where the
            // duck on the user's music reliably fails to lift. When hidden, the
            // notification above is the alert.
            if (window.speechSynthesis && !document.hidden && localStorage.getItem('ttsEnabled') !== 'false') {
                try {
                    const nextCheck = document.querySelector('.check-circle:not(.checked)');
                    let utterText = 'Rest complete.';
                    if (nextCheck) {
                        const baseId = nextCheck.id.replace('_check', '');
                        const loadEl = document.getElementById(`${baseId}_load`);
                        const repsEl = document.getElementById(`${baseId}_reps`);
                        const exName = loadEl ? (loadEl.dataset.exname || '') : '';
                        const rawLoad = loadFieldKg(loadEl);
                        const load = Number.isFinite(rawLoad) ? kgDisp(rawLoad) : '';
                        const reps = repsEl ? (repsEl.value || '') : '';
                        if (exName) {
                            const unit = getUnit();
                            const loadStr = load !== '' ? `${load} ${unit}` : '';
                            const repsStr = reps ? `for ${reps} reps` : '';
                            utterText = `Rest complete. Next up: ${exName}${loadStr ? ', ' + loadStr : ''}${repsStr ? ', ' + repsStr : ''}.`;
                        }
                    }
                    window.speechSynthesis.cancel();
                    const utt = new SpeechSynthesisUtterance(utterText);
                    utt.rate = 1.0;
                    utt.volume = 0.9;
                    window.speechSynthesis.speak(utt);
                } catch(_) {}
            }
        }

        // Cascade an activation's load forward to its Myo back-offs (same load) and Drop sets
        // (activation load × cumulative dropFactor), stopping at the next activation block.
        // Only updates sets that are NOT yet checked. Shared by toggleCheck (on check) and the
        // live load-input handler (so editing the activation weight re-strips the drops instantly).
        window.cascadeMyoDropLoads = function(loadInput, exName) {
            if (!loadInput || loadFieldKgString(loadInput) === '') return;
            const baseId = loadInput.id.replace('_load', '');
            const exIdMatch = baseId.match(/(ex-\d+)/);
            const currentBlockMatch = baseId.match(/_b(\d+)_/);
            if (!exIdMatch || !currentBlockMatch) return;
            const exId = exIdMatch[1];
            const currentBIndex = parseInt(currentBlockMatch[1]);
            const allLoadInputs = document.querySelectorAll(`input[id^="${exId}_b"][id$="_load"]`);
            const currentLoad = loadFieldKgString(loadInput); // kg
            const activationBase = parseFloat(currentLoad);

            let foundCurrent = false;
            for (let input of allLoadInputs) {
                if (input.id === loadInput.id) { foundCurrent = true; continue; }
                if (!foundCurrent) continue;

                const targetCheck = document.getElementById(input.id.replace('_load', '_check'));
                // Stop cascading if we hit a NEW Activation block
                if (targetCheck && targetCheck.dataset.myotype === 'activation' && !input.id.includes(`_b${currentBIndex}_`)) {
                    break;
                }
                if (targetCheck && !targetCheck.classList.contains('checked')) {
                    let cascadeLoad = currentLoad;
                    const dropFactor = targetCheck.dataset.myotype === 'drop' ? parseFloat(targetCheck.dataset.dropfactor) : NaN;
                    if (!isNaN(dropFactor) && !isNaN(activationBase)) {
                        cascadeLoad = String(roundForEquipment(activationBase * dropFactor, exName));
                    }
                    setLoadField(input, cascadeLoad);
                    saveSessionState(input.id, cascadeLoad);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
            }
        };

        // --- SMART CASCADE AUTO-FILL AND LOCK ---
        window.toggleCheck = function(el) {
            if (document.querySelector('.preview-mode')) return; // Safety check
            if (navigator.vibrate) navigator.vibrate(15); // Tiny physical tap!
            
        // NEW: Instantly request notification permission on their first physical tap
            if ("Notification" in window && Notification.permission === "default") {
                Notification.requestPermission().then(permission => {
                    console.log("Notification permission:", permission);
                });
            }
            el.classList.toggle('checked');
            const isChecked = el.classList.contains('checked');
            saveSessionState(el.id, isChecked);

            const baseId = el.id.replace('_check', '');
            if (el.dataset.timerrow === 'true') {
                if (isChecked) {
                    if (window.stopExTimer) window.stopExTimer(baseId);
                } else {
                    // unchecking: clear state so ▶ shows again
                    if (window.exTimerState && window.exTimerState[baseId]) {
                        const s = window.exTimerState[baseId];
                        if (s.interval) clearInterval(s.interval);
                        delete window.exTimerState[baseId];
                    }
                    const btn = document.getElementById(`ex-timer-btn-${baseId}`);
                    if (btn) { btn.disabled = false; btn.classList.remove('done'); btn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'; }
                }
            }
            const loadInput = document.getElementById(baseId + '_load');
            const rpeInput = document.getElementById(baseId + '_rpe');
            const repsInput = document.getElementById(baseId + '_reps'); // NEW: grabs editable reps
            const exName = loadInput ? normalizeExName(loadInput.dataset.exname) : '';
            
            if (isChecked) {
                if (loadInput) loadInput.disabled = true;
                if (rpeInput) rpeInput.disabled = true;
                if (repsInput) repsInput.disabled = true; // Locks reps

                // In BW mode a blank field is bodyweight alone: +0 added, still a real set.
                const bwBlank = !!loadInput && !loadInput.value && getEquipmentMode(exName) === 'bw';
                if (loadInput && (loadInput.value || bwBlank)) {
                    const val = bwBlank ? 0 : loadFieldKg(loadInput);
                    const kgStr = bwBlank ? '0' : loadFieldKgString(loadInput);
                    saveSessionState(loadInput.id, kgStr);
                    
                    let lastUsed = safeParse('lastUsedWeights', {});
                    
                    // NEW: Convert old memory to object and save strictly by Set Number
                    if (typeof lastUsed[exName] !== 'object' || lastUsed[exName] === null) {
                        lastUsed[exName] = { fallback: lastUsed[exName] };
                    }
                    const suffixMatch = loadInput.id.match(/_b\d+_s\d+(?:_extra_\d+)?/);
                    if (suffixMatch) lastUsed[exName][suffixMatch[0]] = kgStr;
                    // The latest logged load also seeds set positions that have never been
                    // done (an added set, a week with one more block): those used to open blank.
                    lastUsed[exName].fallback = kgStr;
                    
                    localStorage.setItem('lastUsedWeights', JSON.stringify(lastUsed));

                    // A blank RPE is read as RPE 10: the most conservative e1RM, and the same
                    // reading the history rebuild uses, so percentage-only sets can set PRs.
                    if (!isNaN(val) && rpeInput) {
                        let actualBests = safeParse('actualBests', {});
                        const reps = repsInput && repsInput.value ? parseFloat(repsInput.value) : (parseFloat(loadInput.dataset.reps) || 0);
                        const rpeEntered = rpeInput.value !== '' && !isNaN(parseFloat(rpeInput.value));
                        const rpeVal = rpeEntered ? parseFloat(rpeInput.value) : 10;
                        
                        let effectiveWeight = val;
                        if (isBodyweightExercise(exName)) {
                            const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                            if (bw > 0) effectiveWeight += bw;
                        }

                        // Calculate Estimated 1RM for true strength comparison
                        const getSetE1RM = (w, r, rpe) => rtsE1RM(w, r, rpe);

                        const newE1RM = getSetE1RM(effectiveWeight, reps, rpeVal);
                        let oldRecord = actualBests[exName];
                        
                        let oldEffectiveWeight = oldRecord ? oldRecord.weight : 0;
                        if (oldRecord && isBodyweightExercise(exName)) {
                            const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                            if (bw > 0) oldEffectiveWeight += bw;
                        }
                        
                        // Fallback to assuming the old record was an RPE 10 if it doesn't have an e1rm saved yet
                        let oldE1RM = oldRecord ? (oldRecord.e1rm || getSetE1RM(oldEffectiveWeight, oldRecord.reps, 10)) : 0;
                        
                        // Buffer to avoid microscopic floating point math errors
                        const isNewE1rmBetter = (newE1RM - oldE1RM) > 0.01;
                        const isSameE1rmButHeavier = !!oldRecord && Math.abs(newE1RM - oldE1RM) <= 0.01 && val > oldRecord.weight;

                        // A 20-rep set's e1RM is not comparable to a 3-rep max, so
                        // high-rep sets display an e1RM but never set an all-time PR.
                        const prEligible = reps > 0 && reps <= PR_MAX_REPS;

                        if (prEligible && (!oldRecord || isNewE1rmBetter || isSameE1rmButHeavier)) {

                            // Detect if this is a PR (only fire if beating a previously established record)
                            if (oldRecord) {
                                fireConfetti();
                                showPRToast(exName, val, reps);
                            }

                            const prStamp = Date.now();
                            // Remember what this set overwrote so unchecking can undo it —
                            // a mistyped 200kg used to leave a permanent phantom PR.
                            saveSessionState(baseId + '_prundo', {
                                exName: exName,
                                prevBest: oldRecord || null,
                                stamp: prStamp
                            });

                            actualBests[exName] = { weight: val, reps: reps, e1rm: newE1RM, date: prStamp };
                            localStorage.setItem('actualBests', JSON.stringify(actualBests));
                            // Append to PR timeline history
                            const prHist = safeParse('prHistory', {});
                            if (!prHist[exName]) prHist[exName] = [];
                            prHist[exName].push({ weight: val, reps: reps, e1rm: parseFloat(newE1RM.toFixed(1)), date: prStamp });
                            if (prHist[exName].length > 30) prHist[exName] = prHist[exName].slice(-30);
                            localStorage.setItem('prHistory', JSON.stringify(prHist));
                        } else {
                            // Not a PR — insult only on top sets that come in below the reference 1RM
                            const ref1RM = getResolved1RM(exName);
                            const isTopSet = el.dataset.blocktype === 'top';
                            if (rpeEntered && isTopSet && ref1RM > 0 && newE1RM > 0 && newE1RM < ref1RM * NO_LIFT_MARGIN && !insultedThisSession[exName]) {
                                insultedThisSession[exName] = true;
                                showInsultToast(exName);
                            }
                        }
                    }
                }
                if (rpeInput && rpeInput.value) {
                    saveSessionState(rpeInput.id, rpeInput.value);
                }
                if (repsInput && repsInput.value) {
                    saveSessionState(repsInput.id, repsInput.value); // Saves actual reps
                }

                // Cascade ONLY load to next sets (keep target RPE and reps as default)
                const myoType = el.dataset.myotype;
                const currentLoad = loadInput ? loadFieldKgString(loadInput) : ''; // kg

                if (myoType === 'activation' && currentLoad !== '') {
                    // MYO-REP / DROP-SET CASCADE: Push load to next sets, but STOP if we hit a new Activation block.
                    // Only an Activation set triggers this; Myo back-offs get the same load, drops get the
                    // activation load stripped by their cumulative factor. Checking a drop never cascades.
                    window.cascadeMyoDropLoads(loadInput, exName);
                } else {
                    // STANDARD CASCADE: Only push load to next sets within the SAME block
                    const match = baseId.match(/(ex-\d+_b\d+)_s(\d+)/);
                    if (match) {
                        const blockPrefix = match[1];
                        let currentSet = parseInt(match[2]);

                        let nextSet = currentSet + 1;
                        // A load the lifter typed into a later set (a planned ramp) is theirs:
                        // only sets nobody has touched follow the one just done.
                        const typedIn = safeParse(getWorkoutKey(), {});
                        while(true) {
                            const nextCheck = document.getElementById(`${blockPrefix}_s${nextSet}_check`);
                            if (!nextCheck) break; 

                            if (!nextCheck.classList.contains('checked')) {
                                const nextLoad = document.getElementById(`${blockPrefix}_s${nextSet}_load`);

                                if (nextLoad && currentLoad !== '' && !typedIn[`${blockPrefix}_s${nextSet}_typed`]) {
                                    setLoadField(nextLoad, currentLoad);
                                    saveSessionState(nextLoad.id, currentLoad);
                                    
                                    // This triggers the e1RM button on this future set to recalculate 
                                    // using the cascaded weight + its original untouched RPE!
                                    nextLoad.dispatchEvent(new Event('input', {bubbles: true}));
                                }
                            }
                            nextSet++;
                        }
                    }
                }

                let restSeconds = parseInt(el.dataset.rest) || 90; 

                // UPGRADED: Dynamic RPE-Based Rest Timer for ALL Lifts
                if (!el.dataset.restfixed && loadInput && rpeInput && rpeInput.value !== '') {
                    const rpeVal = parseFloat(rpeInput.value);
                    if (!isNaN(rpeVal)) {
                        if (loadInput.classList.contains('main-load')) {
                            // Main Lifts Scale (Orange)
                            if (rpeVal >= 9) restSeconds = 300;        // RPE 9-10: 5 mins
                            else if (rpeVal >= 8) restSeconds = 240;   // RPE 8-8.5: 4 mins
                            else if (rpeVal >= 7) restSeconds = 180;   // RPE 7-7.5: 3 mins
                            else if (rpeVal >= 6) restSeconds = 150;   // RPE 6-6.5: 2.5 mins
                            else if (rpeVal >= 5) restSeconds = 120;   // RPE 5-5.5: 2 mins
                            else restSeconds = 90;                     // RPE < 5: 1.5 mins
                        } else {
                            // Accessory Lifts Scale (Teal)
                            if (rpeVal >= 9) restSeconds = 180;        // RPE 9-10: 3 mins
                            else if (rpeVal >= 8) restSeconds = 150;   // RPE 8-8.5: 2.5 mins
                            else if (rpeVal >= 7) restSeconds = 120;   // RPE 7-7.5: 2 mins
                            else restSeconds = 90;                     // RPE < 7: 1.5 mins
                        }
                    }
                }

                // MYO-REP TIMER HIJACK: Only 20s if the NEXT set is a Myo Back-off
                if (myoType) {
                    const exIdMatch = baseId.match(/(ex-\d+)/);
                    if (exIdMatch) {
                        const exId = exIdMatch[1];
                        const allChecks = Array.from(document.querySelectorAll(`span[id^="${exId}_b"][id$="_check"]`));
                        const currentIndex = allChecks.findIndex(c => c.id === el.id);
                        if (currentIndex !== -1 && currentIndex + 1 < allChecks.length) {
                            const nextCheck = allChecks[currentIndex + 1];
                            // If the next set is a back-off or a drop, 20s. If it's an Activation, give them full rest!
                            if (nextCheck.dataset.myotype === 'backoff' || nextCheck.dataset.myotype === 'drop') {
                                restSeconds = 20;
                            }
                        }
                    }
                }

                // SUPERSET TIMER HIJACK: Give 15s to switch machines if this exercise links to the next!
                if (el.dataset.superset === 'true') {
                    restSeconds = 15;
                }

                if (!el.dataset.norest) startTimer(restSeconds);
                if (rpeInput && repsInput && loadInput) {
                const weight = loadFieldKg(loadInput);
                const rpeVal = parseFloat(rpeInput.value);
                const reps = parseFloat(repsInput.value);
                
                if (!isNaN(weight) && !isNaN(rpeVal) && !isNaN(reps)) {
                    // This function will auto-generate the set and re-render the screen
                    checkAndAddTargetRpeSet(baseId, weight, rpeVal, reps); 
                }
            }
            } else {
                if (loadInput) loadInput.disabled = false;
                if (rpeInput) rpeInput.disabled = false;
                if (repsInput) repsInput.disabled = false; // Unlocks reps

                // Roll back a PR this set created, so a mistyped entry can be undone
                // by simply unchecking it.
                const undoKey = baseId + '_prundo';
                const session = safeParse(getWorkoutKey(), {});
                const undo = session[undoKey];
                if (undo && undo.exName) {
                    const bests = safeParse('actualBests', {});
                    const hist = safeParse('prHistory', {});
                    if (Array.isArray(hist[undo.exName])) {
                        hist[undo.exName] = hist[undo.exName].filter(e => e && e.date !== undo.stamp);
                        if (hist[undo.exName].length === 0) delete hist[undo.exName];
                        localStorage.setItem('prHistory', JSON.stringify(hist));
                    }

                    // An earlier set can be unchecked after a later one has beaten it.
                    // Keep that later best, and bypass this record in its undo chain so
                    // unchecking the later set cannot resurrect the removed PR.
                    Object.entries(session).forEach(([key, laterUndo]) => {
                        if (key !== undoKey && key.endsWith('_prundo') && laterUndo &&
                            laterUndo.exName === undo.exName && laterUndo.prevBest?.date === undo.stamp) {
                            saveSessionState(key, { ...laterUndo, prevBest: undo.prevBest || null });
                        }
                    });
                    if (bests[undo.exName]?.date === undo.stamp) {
                        let previous = undo.prevBest || null;
                        (hist[undo.exName] || []).forEach(entry => {
                            if (!previous || entry.e1rm > previous.e1rm + 0.01 ||
                                (Math.abs(entry.e1rm - previous.e1rm) <= 0.01 && entry.weight > previous.weight)) {
                                previous = entry;
                            }
                        });
                        if (previous) bests[undo.exName] = previous;
                        else delete bests[undo.exName];
                        localStorage.setItem('actualBests', JSON.stringify(bests));
                    }
                    saveSessionState(undoKey, undefined);
                }
            }
        };

        // Every keystroke in every input used to JSON.parse the whole session blob,
        // mutate it and JSON.stringify it back. Now writes coalesce into a cached
        // object and flush on a short timer. safeParse() flushes first whenever the
        // active session key is read, so no other code path can ever see stale data.
        function saveSessionState(key, value) {
            const workoutKey = getWorkoutKey();
            if (_sessionCacheKey !== workoutKey) {
                flushSessionState();
                _sessionCacheKey = workoutKey;
                _sessionCache = null;
            }
            if (!_sessionCache) {
                _sessionCache = JSON.parse(JSON.stringify(safeParse(workoutKey, {})));
            }
            if (value === undefined) delete _sessionCache[key];
            else _sessionCache[key] = value;
            // A filmed set no longer describes the log after its load or reps change.
            const videoField = key.match(/^(ex-\d+_b\d+_s\d+(?:_extra_\d+)?)_(load|reps)$/);
            if (videoField) {
                const videoKey = videoField[1] + '_video', analysis = _sessionCache[videoKey];
                if (analysis && Number(value) !== analysis[videoField[2]]) {
                    delete _sessionCache[videoKey];
                    document.querySelector(`[data-video-row="${videoField[1]}"]`)?.remove();
                }
            }
            if (!_sessionFlushTimer) _sessionFlushTimer = setTimeout(flushSessionState, 150);
        }

        // Never lose a pending write to a backgrounded or closed tab.
        window.addEventListener('pagehide', flushSessionState);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') flushSessionState();
        });

        window.dismissTargetSet = function(exIndex, bIndex, setId, extraIndex) {
            const workoutKey = getWorkoutKey();
            let savedSession = safeParse(workoutKey, {});
            const extrasKey = `extras_${exIndex}_${bIndex}_${setId}`;
            let extrasArray = savedSession[extrasKey] || [];
            if (extraIndex >= 0 && extraIndex < extrasArray.length) {
                // Remove this and all subsequent extras
                extrasArray = extrasArray.slice(0, extraIndex);
                savedSession[extrasKey] = extrasArray;
                localStorage.setItem(workoutKey, JSON.stringify(savedSession));
                renderWorkout();
            }
        };

        function checkAndAddTargetRpeSet(rowId, weight, inputRpe, reps) {
            // Match standard set (s1) or an extra set attached to it (s1_extra_0)
            const match = rowId.match(/ex-(\d+)_b(\d+)_(s\d+)(?:_extra_(\d+))?/);
            if (!match) return;

            const exIndex = parseInt(match[1]);
            const bIndex = parseInt(match[2]);
            const setIdentifier = match[3]; // e.g., 's1', 's2'
            const extraIdxStr = match[4]; // e.g., undefined, '0', '1'

            const workoutKey = getWorkoutKey();
            let savedSession = safeParse(workoutKey, {});

            // Resolve through the EFFECTIVE exercise list (swaps, added exercises,
            // Myo/Drop conversions) — indexing the raw db crashes on added exercises
            // and reads the wrong block after a mode conversion.
            const ex = getActiveExercises(currentProgram, selectedWeek, selectedDay, workoutKey)[exIndex];
            if (!ex || !ex.blocks) return;
            const block = ex.blocks[bIndex];

            // If the block has no target RPE, we don't calculate anything
            if (!block || !block.targetRpe) return;

            // Determine the index of the extra set we are currently evaluating
            let currentExtraIndex = extraIdxStr !== undefined ? parseInt(extraIdxStr) : -1;
            
            // NEW: The memory key is now permanently tied to the specific base set
            const extrasKey = `extras_${exIndex}_${bIndex}_${setIdentifier}`;
            let extrasArray = savedSession[extrasKey] || [];

            // Did we undershoot?
            if (inputRpe < block.targetRpe) {
                const currentPct = rtsPct(inputRpe, reps);
                const targetPct = rtsPct(block.targetRpe, reps);
                if (!currentPct || !targetPct) return;

                let effectiveWeight = weight;
                if (isBodyweightExercise(ex.name)) {
                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                    if (bw > 0) effectiveWeight += bw;
                }

                const e1rm = effectiveWeight / currentPct;
                let targetEffectiveWeight = roundForEquipment(e1rm * targetPct, ex.name);
                
                let newWeight = targetEffectiveWeight;
                if (isBodyweightExercise(ex.name)) {
                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                    if (bw > 0) newWeight = Math.max(bwLoadFloor(ex.name, bw), targetEffectiveWeight - bw); // Subtract BW back out so it just tells you the added plate weight!
                }

                // Skip if rounded weight is the same as what was just lifted
                if (Math.abs(newWeight - weight) < 0.05) return;

                extrasArray = extrasArray.slice(0, currentExtraIndex + 1);
                extrasArray.push({ reps: reps, rpe: block.targetRpe, weight: newWeight });
                
                savedSession[extrasKey] = extrasArray;

                // --- NEW: Auto-update the rest of the standard sets in this block ---
                const baseSetNum = parseInt(setIdentifier.replace('s', ''));
                for (let sNum = baseSetNum + 1; sNum <= block.sets; sNum++) {
                    const upcomingCheckId = `ex-${exIndex}_b${bIndex}_s${sNum}_check`;
                    const upcomingLoadId = `ex-${exIndex}_b${bIndex}_s${sNum}_load`;
                    
                    // Only update future sets if they haven't been completed yet
                    if (!savedSession[upcomingCheckId]) {
                        savedSession[upcomingLoadId] = newWeight;
                    }
                }
                // --------------------------------------------------------------------

                localStorage.setItem(workoutKey, JSON.stringify(savedSession));
                renderWorkout();

            } else {
                // If we hit target RPE, truncate array to stop generating sets
                const newExtras = extrasArray.slice(0, currentExtraIndex + 1);
                if (newExtras.length !== extrasArray.length) {
                    savedSession[extrasKey] = newExtras;
                    localStorage.setItem(workoutKey, JSON.stringify(savedSession));
                    renderWorkout();
                }
            }
        }

        function attachListeners() {
            document.querySelectorAll('.saveable').forEach(input => {
                input.addEventListener('input', (e) => {
                    // Load fields hold the lifter's unit; the session keeps kg.
                    const isLoad = e.target.id.endsWith('_load');
                    const kgStr = isLoad ? loadFieldKgString(e.target) : '';
                    saveSessionState(e.target.id, isLoad ? kgStr : e.target.value);
                    // Typed by hand, not written by a cascade: later checks leave it alone.
                    if (isLoad && e.isTrusted) saveSessionState(e.target.id.replace(/_load$/, '_typed'), kgStr !== '' ? true : undefined);
                    if(isLoad && kgStr) {
                        let lastUsed = safeParse('lastUsedWeights', {});
                        const exName = normalizeExName(e.target.dataset.exname);
                        
                        // NEW: Save strictly by Set Number when typing
                        if (typeof lastUsed[exName] !== 'object' || lastUsed[exName] === null) {
                            lastUsed[exName] = { fallback: lastUsed[exName] };
                        }
                        const suffixMatch = e.target.id.match(/_b\d+_s\d+(?:_extra_\d+)?/);
                        if (suffixMatch) lastUsed[exName][suffixMatch[0]] = kgStr;

                        localStorage.setItem('lastUsedWeights', JSON.stringify(lastUsed));

                        // LIVE DROP/MYO CASCADE: if the edited load is an Activation set, re-strip the
                        // following drops / back-offs immediately (don't wait for the set to be checked).
                        const chk = document.getElementById(e.target.id.replace('_load', '_check'));
                        if (chk && chk.dataset.myotype === 'activation' && !e.target.disabled) {
                            window.cascadeMyoDropLoads(e.target, exName);
                        }
                    }
                });
            });

            const calculateTrigger = (e) => {
                const input = e.target;
                const rowId = input.dataset.rowid;
                if (!rowId) return;
                
                const loadInput = document.getElementById(`${rowId}_load`);
                const rpeInput = document.getElementById(`${rowId}_rpe`);
                const repsInput = document.getElementById(`${rowId}_reps`); 
                const btn = document.getElementById(`e1rm-btn-${rowId}`);
                
                if(!loadInput || !rpeInput || !repsInput || !btn) return;

                const exName = normalizeExName(loadInput.dataset.exname); // BUG FIX: Defines the exercise name so the engine doesn't crash!

                const weight = loadFieldKg(loadInput) || 0; // Handles empty or 0 inputs (0kg added)
                const rpe = parseFloat(rpeInput.value);
                const reps = parseFloat(repsInput.value); 

                let effectiveWeight = weight;
                if (isBodyweightExercise(exName)) {
                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                    if (bw > 0) effectiveWeight += bw;
                }

                if (effectiveWeight > 0 && rpe >= 0 && rpe <= 10 && reps > 0) {
                    
                    // FIX: Use effectiveWeight (Load + Bodyweight) so Pull-ups/Dips calculate correctly!
                    const e1rm = rtsE1RM(effectiveWeight, reps, rpe);

                    // Display converts; dataset stays in kg because every calculation reads it.
                    btn.innerHTML = `<span class="e1rm-label">e1RM</span><span class="e1rm-value">${kgDisp(e1rm)}</span>`;
                    btn.dataset.e1rm = e1rm;
                    btn.classList.add('ready');

                    // PR badge: light up if this e1rm beats the stored best
                    const _actBests = safeParse('actualBests', {});
                    const _best = _actBests[exName];
                    const _bestE1rm = _best ? (_best.e1rm || 0) : 0;
                    if (reps <= PR_MAX_REPS && _bestE1rm > 0 && e1rm > _bestE1rm + 0.01) {
                        btn.classList.add('pr');
                    } else {
                        btn.classList.remove('pr');
                    }
                } else {
                    btn.innerHTML = `<span class="e1rm-label">Calc</span><span class="e1rm-value">--</span>`;
                    btn.dataset.e1rm = "0";
                    btn.classList.remove('ready');
                    btn.classList.remove('pr');
                }
            };

            document.querySelectorAll('.calc-trigger').forEach(input => {
                input.addEventListener('input', calculateTrigger);
                if(input.value) calculateTrigger({target: input}); 
            });

            document.querySelectorAll('.e1rm-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const currentBtn = e.currentTarget;
                    const exId = currentBtn.dataset.exid;
                    const exName = normalizeExName(currentBtn.dataset.exname);
                    const e1rm = parseFloat(currentBtn.dataset.e1rm);
                    const clickedRowId = currentBtn.dataset.rowid;
                    
                    const clickedLoadInput = document.getElementById(`${clickedRowId}_load`);
                    const clickedWeight = clickedLoadInput ? (loadFieldKg(clickedLoadInput) || 0) : 0;
                    
                    if (e1rm > 0) {
                        // One tap used to rewrite the reference 1RM for good, and on a
                        // percentage program that silently threw away the progressed
                        // training max. Now the training max is kept (setReference1RM)
                        // and the whole tap can be undone from the toast.
                        const before1RM = Number(safeParse('global1RMs', {})[exName]) || 0;
                        const reseeded = setReference1RM(exName, e1rm);
                        const rewritten = []; // [loadInputId, kg before]
                        const usesTrainingMax = !!document.querySelector(`input[id$="_load"][data-exid="${exId}"][data-training-max="true"]`);
                        
                        const headerE1rm = document.getElementById(`global-e1rm-${exId}`);
                        if(headerE1rm && !usesTrainingMax) headerE1rm.innerText = `Ref 1RM: ${kgDisp(e1rm)} ${unitSuffix()}`;

                        const clickedBlockMatch = clickedRowId.match(/_b(\d+)_/);
                        const clickedBlockIdx = clickedBlockMatch ? clickedBlockMatch[1] : null;

                        document.querySelectorAll(`input[id$="_load"][data-exid="${exId}"]`).forEach(loadInput => {
                            // Training-max prescriptions are adjusted between weeks, not from a set e1RM.
                            if (loadInput.dataset.trainingMax === 'true') return;
                            const targetRowId = loadInput.dataset.rowid;
                            const checkCircle = document.getElementById(`${targetRowId}_check`);
                            
                            // FIX: Skip sets that are already checked, AND skip the exact row you just clicked
                            // so it doesn't overwrite your manual entry!
                            if (targetRowId === clickedRowId || (checkCircle && checkCircle.classList.contains('checked'))) {
                                return; 
                            }
                            
                            const targetBlockMatch = targetRowId.match(/_b(\d+)_/);
                            const targetBlockIdx = targetBlockMatch ? targetBlockMatch[1] : null;
                            const pct = parseFloat(loadInput.dataset.pct);
                            
                            const targetRepsInput = document.getElementById(`${targetRowId}_reps`);
                            const targetRpeInput = document.getElementById(`${targetRowId}_rpe`);
                            
                            let targetPct = pct || 0; // Fallback to programmed percent
                            
                            // Prioritize true Auto-Regulation (RPE) over rigid percentage
                            if (targetRepsInput && targetRpeInput && targetRpeInput.value) {
                                const trReps = parseFloat(targetRepsInput.value);
                                const trRpe = parseFloat(targetRpeInput.value);
                                
                                if (trReps > 0 && trRpe >= 0 && trRpe <= 10) {
                                    targetPct = rtsPct(trRpe, trReps) || targetPct;
                                }
                            }

                            // Calculate weight based on percentage
                            if (targetPct > 0) {
                                let targetWeight = roundForEquipment(e1rm * targetPct, exName);
                                
                                if (isBodyweightExercise(exName)) {
                                    const bw = parseFloat(localStorage.getItem('userBodyweight')) || 0;
                                    if (bw > 0) targetWeight = Math.max(bwLoadFloor(exName, bw), targetWeight - bw);
                                }
                                
                                rewritten.push([loadInput.id, loadFieldKgString(loadInput)]);
                                setLoadField(loadInput, targetWeight);
                                saveSessionState(loadInput.id, targetWeight); 
                                loadInput.dispatchEvent(new Event('input', {bubbles: true}));
                                
                            // ONLY cascade the raw weight if it's a straight-volume block (no pct, no RPE)
                            } else if (clickedBlockIdx !== null && clickedBlockIdx === targetBlockIdx) {
                                if (clickedWeight > 0) {
                                    rewritten.push([loadInput.id, loadFieldKgString(loadInput)]);
                                    setLoadField(loadInput, clickedWeight);
                                    saveSessionState(loadInput.id, clickedWeight);
                                    loadInput.dispatchEvent(new Event('input', {bubbles: true})); 
                                }
                            }
                        });
                        
                        updateDashboard(); 
                        showUndoToast(`${escapeHtml(exName)} ref 1RM: ${kgDisp(e1rm)} ${unitSuffix()}`, () => {}, () => {
                            restoreReference1RM(exName, before1RM, reseeded);
                            const session = safeParse(getWorkoutKey(), {});
                            rewritten.forEach(([id, kg]) => {
                                // A set checked off since the tap keeps what was lifted.
                                if (!session[id.replace(/_load$/, '_check')]) saveSessionState(id, kg === '' ? undefined : kg);
                            });
                            renderWorkout();
                            updateDashboard();
                        });
                    }
                });
            });
        }

        function renderStreak() {
            const container = document.getElementById('streak-container');
            if(!container) return;
            let history = safeParse('workoutHistory', []);
            // log.id is the completion timestamp and is the same source the heatmap
            // and chart use. This used to parse h.date — a LOCALISED display string
            // ("Mar 17, 2026") — whose parsing is implementation-defined, and which
            // yields NaN (so: silently never a match) for any log without it.
            let workoutDates = history.map(h => {
                const ts = parseInt(h && h.id);
                const d = new Date(isNaN(ts) ? Date.parse(h && h.date) : ts);
                if (isNaN(d.getTime())) return NaN;
                d.setHours(0, 0, 0, 0);
                return d.getTime();
            }).filter(t => !isNaN(t));
            
            // Get today in your local timezone
            let today = new Date();
            today.setHours(0,0,0,0);
            
            // The training week (Settings > Week starts on), same start as "This week".
            let startOfStreak = weekStartDate();

            let html = '';
            const dayLabels = Array.from({ length: 7 }, (_, i) => WEEKDAY_NAMES[(weekStartDay() + i) % 7][0]);

            for (let i = 0; i < 7; i++) {
                let d = new Date(startOfStreak);
                d.setDate(startOfStreak.getDate() + i);
                
                let isDone = workoutDates.includes(d.getTime());
                let isToday = d.getTime() === today.getTime();
                let content = isDone ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>' : dayLabels[i];
                
                // Dim future days so you know the week isn't over yet
                if (d.getTime() > today.getTime()) {
                    html += `<div class="streak-day"><div class="s-dot" style="opacity: 0.3;">${dayLabels[i]}</div></div>`;
                } else {
                    let cls = isDone ? 's-dot active' : (isToday ? 's-dot today' : 's-dot');
                    html += `<div class="streak-day"><div class="${cls}">${content}</div></div>`;
                }
            }
            container.innerHTML = html;
        }

        function updateAnalytics() {
            renderStreak();
            // This training week against the one before. Lifetime totals were numbers
            // nobody could act on; these say whether the week is on track.
            const history = (typeof workoutHistoryCache !== 'undefined' && workoutHistoryCache.length) ? workoutHistoryCache : safeParse('workoutHistory', []);
            const thisWeek = weekStartDate(), prevWeek = new Date(thisWeek);
            prevWeek.setDate(prevWeek.getDate() - 7); // by date, so a DST change does not shift it
            const weekStart = thisWeek.getTime(), lastStart = prevWeek.getTime();
            const wk = { n: 0, sets: 0, vol: 0 }, last = { n: 0, sets: 0, vol: 0 };
            history.forEach(log => {
                const ts = parseInt(log.id, 10);
                const bucket = ts >= weekStart ? wk : ts >= lastStart ? last : null;
                if (!bucket) return;
                bucket.n++; bucket.sets += (log.sets || 0); bucket.vol += (log.volume || 0);
            });
            const formatVol = (vKg) => {
                const v = getUnit() === 'lbs' ? vKg * 2.2046 : vKg;
                const u = unitSuffix();
                if (v >= 1000000) return (v/1000000).toFixed(1) + 'm ' + u;
                if (v >= 1000) return (v/1000).toFixed(1) + 'k ' + u;
                return Math.round(v) + ' ' + u;
            };
            const prog = localStorage.getItem('activeProgram');
            const planned = prog && db[prog] && db[prog].weeks ? Object.keys(db[prog].weeks[Object.keys(db[prog].weeks)[0]] || {}).length : 0;
            const wEl = document.getElementById('lt-workouts');
            const sEl = document.getElementById('lt-sets');
            const vEl = document.getElementById('lt-vol');
            const cEl = document.getElementById('wk-compare');
            if(wEl) wEl.innerHTML = planned ? `${wk.n}<small> of ${planned}</small>` : String(wk.n);
            if(sEl) sEl.innerText = wk.sets;
            if(vEl) vEl.innerText = formatVol(wk.vol);
            if(cEl) cEl.textContent = last.n
                ? `Last week: ${last.n} ${last.n === 1 ? 'session' : 'sessions'}, ${last.sets} sets, ${formatVol(last.vol)}.`
                : (wk.n ? 'Nothing logged last week.' : 'Nothing logged yet this week.');
        }

        async function cancelActiveWorkout() {
            const confirmed = await showConfirm(
                "Stop Workout?",
                "Are you sure you want to cancel this active session? Your entered data will be cleared, and any PRs hit today will be reverted.",
                "Stop Workout",
                "Keep Lifting",
                true
            );
            if (confirmed) {
                discardActiveWorkout();
                renderDayPills();
                renderWorkout();
                updateBanners();
                closeTimer();
                updateDashboard();
            }
        }
        // --- CUSTOM WORKOUT LOGIC ---

        // An "empty workout" that was opened and left: no exercises, never completed, not
        // running, nothing typed. Each tap on "Start an empty workout" used to leave one.
        function isAbandonedEmptyWorkout(pid, prog) {
            if (!prog || prog.name !== 'On-the-Fly Workout') return false;
            const days = Object.values(prog.weeks || {}).flatMap(w => Object.values(w || {}));
            if (days.some(d => Array.isArray(d) && d.length)) return false;
            if (activeWorkout && activeWorkout.program === pid) return false;
            return !Object.keys(completedDays).some(k => k.startsWith(pid + '_w')) && !localStorage.getItem(`${pid}_w1_d1`);
        }
        // A custom workout is written to the library once it has something in it or
        // has been started, not when its (still empty) screen is first opened.
        function persistCustomProgram(pid) {
            if (!pid || !pid.startsWith('Custom_') || !db[pid]) return;
            const customProgs = safeParse('customPrograms', {});
            customProgs[pid] = db[pid];
            localStorage.setItem('customPrograms', JSON.stringify(customProgs));
        }
        // Main lifts are the three competition lifts by exact name, never by substring
        // ("Dumbbell Bench" and "Goblet Squat" are accessories).
        function isExactSBD(name) {
            const n = String(normalizeExName(name) || '').trim().toLowerCase();
            return Object.prototype.hasOwnProperty.call(SBD_PARENTS, n) || Object.values(SBD_PARENTS).some(parent => parent.toLowerCase() === n);
        }
        // The minimum a program must be for the app to open it: weeks > days > exercises
        // with a name and blocks that each have a set count.
        function isValidProgram(data) {
            const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
            if (!isObj(data) || !isObj(data.weeks) || !Object.keys(data.weeks).length) return false;
            return Object.values(data.weeks).every(week => isObj(week) && Object.keys(week).length &&
                Object.values(week).every(day => Array.isArray(day) && day.every(ex =>
                    isObj(ex) && typeof ex.name === 'string' && Array.isArray(ex.blocks) &&
                    ex.blocks.every(b => isObj(b) && Number(b.sets) >= 1))));
        }

        const originalInitApp = initApp;
        initApp = async function() {
            // 1. Get custom workouts from browser memory
            const customProgs = safeParse('customPrograms', {});

            // The Caroline Girvan template used to be seeded here. It is removed on every
            // boot, so restoring an old backup does not bring it back.
            if (customProgs.Custom_caroline_girvan_fb) {
                delete customProgs.Custom_caroline_girvan_fb;
                localStorage.setItem('customPrograms', JSON.stringify(customProgs));
            }

            // Technique test: seeded ONCE (seededTemplates_v2, in BACKUP_MIGRATIONS), so a
            // deleted template stays deleted. Blocks use pct, not targetRpe, on purpose: a
            // targetRpe block makes the target-set engine add a heavier set whenever the
            // logged RPE is under target, and the test needs the same load for every variant.
            // Blocks are not 'top' either, so a worse variant does not get the "No lift" toast.
            if (!localStorage.getItem('seededTemplates_v2') && !customProgs.Custom_technique_test) {
                const lift = (name, testSets, notes) => ({ name, type: 'main', notes, blocks: [
                    { type: 'backoff', sets: 1, reps: 3, pct: 0.80, restSec: 150 },
                    { type: 'backoff', sets: testSets, reps: 3, pct: 0.85, restSec: 210 }
                ] });
                customProgs.Custom_technique_test = {
                    name: 'Technique test',
                    weeks: { 1: { 1: [
                        lift('Squat', 4, "Technique test. Change one thing only (grip width, stance, foot angle...). Set 1 is a feeler at 80%. Then four triples at the same load, 85% (about RPE 7.5): sets 1 and 4 are variant A, sets 2 and 3 variant B. Log RPE on every set and tap the set number to note the variant. Same load, lower RPE wins. Repeat the test once before you switch, then write the winner in the technique guide's Notes."),
                        lift('Bench Press', 4, "Technique test. Change one thing only (grip width, stance, foot angle...). Set 1 is a feeler at 80%. Then four triples at the same load, 85% (about RPE 7.5): sets 1 and 4 are variant A, sets 2 and 3 variant B. Log RPE on every set and tap the set number to note the variant. Same load, lower RPE wins. Repeat the test once before you switch, then write the winner in the technique guide's Notes."),
                        lift('Deadlift', 3, "Technique test. Change one thing only (grip width, stance, foot angle...). Set 1 is a feeler at 80%. Then three triples at the same load, 85% (about RPE 7.5): sets 1 and 3 are variant A, set 2 variant B. Log RPE on every set and tap the set number to note the variant. Same load, lower RPE wins. Repeat the test once before you switch, then write the winner in the technique guide's Notes.")
                    ] } }
                };
                localStorage.setItem('customPrograms', JSON.stringify(customProgs));
            }
            localStorage.setItem('seededTemplates_v2', '1');

            // 2. SAFETY CHECK: If db (from database.js) doesn't exist, create it
            if (typeof window.db === 'undefined') window.db = {};

            // 3. Merge custom workouts and the lifter's own programs INTO the database.
            // A stored program can never replace a built-in one (an import carrying a
            // built-in's id used to), and empty workouts that were never run are dropped.
            const builtIn = new Set(Object.keys(window.db));
            let pruned = false;
            Object.keys(customProgs).forEach(k => {
                if (isAbandonedEmptyWorkout(k, customProgs[k])) { delete customProgs[k]; pruned = true; return; }
                if (k.startsWith('Custom_') && !builtIn.has(k)) window.db[k] = customProgs[k];
            });
            if (pruned) localStorage.setItem('customPrograms', JSON.stringify(customProgs));
            const userProgs = safeParse('userPrograms', {});
            Object.keys(userProgs).forEach(k => {
                if (k.startsWith('User_') && !builtIn.has(k)) window.db[k] = userProgs[k];
            });

            // 4. Run the original boot sequence
            await originalInitApp();
        };

        const originalToggleWorkoutState = toggleWorkoutState;
        toggleWorkoutState = async function(action) {
            if (action === 'start') persistCustomProgram(currentProgram);
            const customProgs = safeParse('customPrograms', {});
            const isCustom = !!customProgs[currentProgram];

            // Only prompt for a name if it's a custom workout and hasn't been named yet!
            if (action === 'finish' && isCustom && db[currentProgram].name === "On-the-Fly Workout") {
                const keyForSummary = getWorkoutKey(); 
                const durationMs = activeWorkout && activeWorkout.startTime ? (Date.now() - activeWorkout.startTime) : 0;
                
                document.getElementById('save-custom-modal').style.display = 'flex';
                window.pendingFinishData = { key: keyForSummary, duration: durationMs };
                return; // Pauses the finish process
            }
            return await originalToggleWorkoutState(action);
        };

        function executeFinish(key, durationMs) {
            finishWorkout(key, durationMs);
        }

        window.startCustomWorkout = async function() {
            const customId = 'Custom_' + Date.now();
            db[customId] = {
                name: "On-the-Fly Workout",
                weeks: { 1: { 1: [] } } 
            };
            
            // Not written to the library yet: see persistCustomProgram.
            
            currentProgram = customId;
            selectedWeek = '1';
            selectedDay = '1';
            
            // Note: We intentionally DO NOT set `activeWorkout` here so it acts purely as a preview 
            // until you actually click "Start Workout"!
            
            updateLibraryUI();
            switchTab('workout-screen');
            renderWeekPills();
            renderDayPills();
            renderWorkout();
            updateBanners();
        };

        window.setAddExMode = function(mode) {
            document.getElementById('add-ex-standard-fields').style.display = mode === 'standard' ? 'flex' : 'none';
            document.getElementById('add-ex-myo-fields').style.display = mode === 'myo' ? 'flex' : 'none';
            document.getElementById('add-ex-mode-standard').classList.toggle('active', mode === 'standard');
            document.getElementById('add-ex-mode-myo').classList.toggle('active', mode === 'myo');
        };

        window.submitNewExercise = function() {
            const name = document.getElementById('add-ex-name').value.trim() || "New Exercise";
            const isMain = isExactSBD(name);
            const isMyo = document.getElementById('add-ex-mode-myo').classList.contains('active');

            let blocks, notes;
            if (isMyo) {
                const actReps = parseInt(document.getElementById('add-ex-act-reps').value) || 12;
                const actRpe = parseFloat(document.getElementById('add-ex-act-rpe').value);
                const boSets = parseInt(document.getElementById('add-ex-bo-sets').value) || 4;
                const boReps = parseInt(document.getElementById('add-ex-bo-reps').value) || 5;
                notes = 'myo';
                blocks = [
                    { type: 'work', sets: 1, reps: actReps, targetRpe: isNaN(actRpe) ? 8.0 : actRpe },
                    { type: 'backoff', sets: boSets, reps: boReps, targetRpe: null }
                ];
            } else {
                const sets = parseInt(document.getElementById('add-ex-sets').value) || 3;
                const reps = parseInt(document.getElementById('add-ex-reps').value) || 10;
                const rpeVal = parseFloat(document.getElementById('add-ex-rpe').value);
                notes = null;
                blocks = [{ type: 'work', sets, reps, targetRpe: isNaN(rpeVal) ? null : rpeVal }];
            }
            const isCustomProgram = currentProgram && currentProgram.startsWith('Custom_');
            const newExercise = { name, type: isMain ? 'main' : 'accessory', notes: notes || null, blocks };

            if (isCustomProgram) {
                const dayExercises = db[currentProgram].weeks[selectedWeek][selectedDay];
                // Only append a block to an existing exercise when standard mode (not myo — myo always creates new)
                if (!isMyo && dayExercises.length > 0 && dayExercises[dayExercises.length - 1].name.toLowerCase() === name.toLowerCase()) {
                    dayExercises[dayExercises.length - 1].blocks.push(blocks[0]);
                } else {
                    dayExercises.push(newExercise);
                }
                persistCustomProgram(currentProgram);
            } else {
                const key = getWorkoutKey();
                let savedSession = safeParse(key, {});
                if (!savedSession.addedExercises) savedSession.addedExercises = [];

                const lastAdded = savedSession.addedExercises[savedSession.addedExercises.length - 1];
                if (!isMyo && lastAdded && !lastAdded.isDeleted && lastAdded.name.toLowerCase() === name.toLowerCase()) {
                    lastAdded.blocks.push(blocks[0]);
                } else {
                    savedSession.addedExercises.push(newExercise);
                }
                localStorage.setItem(key, JSON.stringify(savedSession));
            }

            document.getElementById('add-exercise-modal').style.display = 'none';
            document.getElementById('add-ex-name').value = '';
            document.getElementById('add-ex-rpe').value = '';
            setAddExMode('standard'); // reset to standard mode for next open
            renderWorkout();
        };

        window.deleteCustomProgram = async function(pid) {
            const confirmed = await showConfirm(
                "Delete Custom Template?",
                "Are you sure you want to delete this custom workout? Your logged history will remain safe.",
                "Delete",
                "Cancel",
                true
            );
            if (confirmed) {
                let customProgs = safeParse('customPrograms', {});
                delete customProgs[pid];
                localStorage.setItem('customPrograms', JSON.stringify(customProgs));
                delete db[pid];
                
                // NEW: Safely cancel any active session tied to this deleted template
                if (activeWorkout && activeWorkout.program === pid) {
                    discardActiveWorkout();
                    updateBanners();
                }
                
                if (currentProgram === pid) {
                    currentProgram = null;
                    // BUG FIX: Removed the line that was deleting your main activeProgram!
                    switchTab('library-screen');
                }
                
                updateLibraryUI();
                updateDashboard(); // Refreshes the dashboard to keep it perfectly synced
            }
        };

        window.confirmSaveCustom = function() {
            const name = document.getElementById('save-custom-name').value.trim() || "My Custom Workout";
            db[currentProgram].name = name;
            
            let customProgs = safeParse('customPrograms', {});
            customProgs[currentProgram] = db[currentProgram];
            localStorage.setItem('customPrograms', JSON.stringify(customProgs));
            
            document.getElementById('save-custom-modal').style.display = 'none';
            updateLibraryUI();
            
            if (window.pendingFinishData) {
                executeFinish(window.pendingFinishData.key, window.pendingFinishData.duration);
                window.pendingFinishData = null;
            }
        };

        window.skipSaveCustom = function() {
            document.getElementById('save-custom-modal').style.display = 'none';
            if (window.pendingFinishData) {
                executeFinish(window.pendingFinishData.key, window.pendingFinishData.duration);
                window.pendingFinishData = null;
            }
        };
        window.restartCustomWorkout = async function() {
            const confirmed = await showConfirm(
                "Run Template Again?",
                "This will clear the checkmarks from your last session so you can run this workout fresh today. (Your past history logs are safe!)",
                "Start Fresh",
                "Cancel",
                false
            );
            
            if (confirmed) {
                const key = getWorkoutKey();
                
                // Clear old checkmarks and session data so the boxes unlock
                flushSessionState();
                localStorage.removeItem(key); 
                delete completedDays[key];
                localStorage.setItem('completedDays', JSON.stringify(completedDays));
                
                // Fire up the timer and start the workout immediately!
                toggleWorkoutState('start');
            }
        };

        window.fireConfetti = function() {
            // Burst from center (PRs and general celebration)
            const colors = ['var(--accent)', 'var(--teal)', '#fff'];
            for (let i = 0; i < 40; i++) {
                const conf = document.createElement('div');
                conf.style.cssText = 'position:fixed;width:8px;height:8px;left:50%;top:50%;z-index:9999;pointer-events:none;';
                conf.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
                conf.style.borderRadius = Math.random() > 0.5 ? '50%' : '2px';
                document.body.appendChild(conf);
                const angle = Math.random() * Math.PI * 2;
                const v = 50 + Math.random() * 200;
                conf.animate([
                    { transform: 'translate(-50%,-50%) scale(1) rotate(0deg)', opacity: 1 },
                    { transform: `translate(calc(-50% + ${Math.cos(angle)*v}px),calc(-50% + ${Math.sin(angle)*v - 100}px)) scale(0) rotate(${Math.random()*720}deg)`, opacity: 0 }
                ], { duration: 800 + Math.random() * 500, easing: 'cubic-bezier(0.25,0.46,0.45,0.94)' }).onfinish = () => conf.remove();
            }
            // Floating pieces on summary card (workout complete screen)
            const card = document.querySelector('.summary-card');
            if (card) {
                card.querySelectorAll('.confetti-piece').forEach(el => el.remove());
                const cardColors = ['var(--accent)','#fb923c','#fbbf24','var(--teal)','#ffffff','#ef4444'];
                for (let i = 0; i < 22; i++) {
                    const el = document.createElement('div');
                    el.className = 'confetti-piece';
                    el.style.cssText = `left:${8 + Math.random()*84}%;background:${cardColors[i % cardColors.length]};width:${6+Math.random()*6}px;height:${6+Math.random()*6}px;border-radius:${Math.random()>0.5?'50%':'2px'};animation-delay:${(Math.random()*0.6).toFixed(2)}s;animation-duration:${(1.8+Math.random()).toFixed(2)}s;`;
                    card.appendChild(el);
                }
            }
            if (navigator.vibrate) navigator.vibrate([100, 50, 100]);
        };

        // --- THE RPE HUB WINDOW (MODAL) ENGINE ---

        // 1. Decision-tree flow: answer Yes to exit at that RPE, No to continue down
        const rpeFlowSteps = [
            { q: "Was this too easy to count as a true work set?",   rpe: "5.5" },
            { q: "Was this fairly easy like a warm-up weight?",       rpe: "6"   },
            { q: "Was this a borderline warm-up weight?",             rpe: "6.5" },
            { q: "Was the speed fairly quick like an easy opener?",   rpe: "7"   },
            { q: "Could you have <b>MAYBE</b> done 3 more reps?",     rpe: "7.5" },
            { q: "Could you have <b>DEFINITELY</b> done 2 more reps?",rpe: "8"   },
            { q: "Could you have <b>MAYBE</b> done 2 more reps?",     rpe: "8.5" },
            { q: "Could you have <b>DEFINITELY</b> done 1 more rep?", rpe: "9"   },
            { q: "Could you have <b>MAYBE</b> done 1 more rep?",      rpe: "9.5" },
        ];

        // 2. Function to generate and open the Hub
        window.openRpeHub = function() {
            const scroller = document.getElementById('rpe-modal-scroller');

            let html = '<div class="rpe-flow">';
            rpeFlowSteps.forEach((step, i) => {
                const rpeNum = parseFloat(step.rpe);
                const badgeColor = rpeNum <= 7 ? 'var(--teal)' : rpeNum <= 8.5 ? 'var(--accent)' : 'var(--danger)';
                html += `
                <div class="rpe-flow-row">
                    <span class="rpe-flow-q">${step.q}</span>
                    <span class="rpe-flow-yes">Yes <span class="rpe-flow-badge" style="background:${badgeColor}">@${step.rpe}</span></span>
                </div>`;
                if (i < rpeFlowSteps.length - 1) {
                    html += `<div class="rpe-flow-no">No ↓</div>`;
                }
            });
            html += `
                <div class="rpe-flow-no">No ↓</div>
                <div class="rpe-flow-final"><span class="rpe-flow-badge" style="background:var(--danger)">@10</span> Maximal effort — nothing left in the tank</div>
            </div>`;

            scroller.innerHTML = html;
            document.getElementById('rpe-modal').style.display = 'flex';
        };

        // 3. Simple Close Function
        window.closeRpeModal = function() {
            document.getElementById('rpe-modal').style.display = 'none';
        };

        // --- HOME SCREEN: PROGRAM OVERVIEW MODAL ---
        
        // 1. New Accordion Function to toggle exercise lists
        window.toggleOverviewDay = function(prog, w, d) {
            const detailsDiv = document.getElementById(`overview-w${w}-details`);
            if (!detailsDiv) return;
            
            const currentShowing = detailsDiv.dataset.showingDay;
            const weekCard = detailsDiv.parentElement;
            
            // Remove highlight from all pills in this week
            weekCard.querySelectorAll('.overview-day-pill').forEach(p => {
                p.style.boxShadow = 'none';
                p.style.transform = 'scale(1)';
            });

            if (currentShowing === d) {
                // Close if clicking the same day
                detailsDiv.style.display = 'none';
                detailsDiv.dataset.showingDay = '';
            } else {
                // Open and populate
                const exercises = db[prog]?.weeks[w]?.[d] || [];
                
                let exHtml = '';
                
                if (exercises.length === 0) {
                    exHtml += `<div style="color: var(--text-muted); font-size: 12px; font-style: italic; text-align: center; padding: 10px 0;">Rest Day / No Exercises</div>`;
                } else {
                    exHtml += `<div style="display: flex; flex-direction: column; gap: 8px;">`;
                    exercises.forEach((ex, idx) => {
                        // Keep the color logic, but move it to a left-border stripe and the number
                        const isMain = ex.type ? ex.type === 'main' : (ex.name.toLowerCase() === 'squat' || ex.name.toLowerCase() === 'bench press' || ex.name.toLowerCase() === 'deadlift');
                        const stripeColor = isMain ? 'var(--accent)' : 'var(--teal)';

                        exHtml += `
                        <div style="display: flex; align-items: center; gap: 12px; background: rgba(var(--tint-rgb),0.03); padding: 10px 12px; border-radius: 8px; border: 1px solid rgba(var(--tint-rgb),0.02); border-left: 3px solid ${stripeColor};">
                            <div style="width: 22px; height: 22px; border-radius: 6px; background: rgba(var(--tint-rgb),0.05); color: ${stripeColor}; font-size: 11px; font-weight: 900; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">${idx + 1}</div>
                            <span style="flex: 1; min-width: 0; font-weight: 700; font-size: 13px; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(ex.name)}</span>
                        </div>`;
                    });
                    exHtml += `</div>`;
                }

                detailsDiv.innerHTML = exHtml;
                detailsDiv.style.display = 'block';
                detailsDiv.dataset.showingDay = d;

                // Add a bold "pop" highlight to the active pill
                const activePill = document.getElementById(`overview-pill-${w}-${d}`);
                if (activePill) {
                    activePill.style.boxShadow = '0 0 0 2px var(--input-bg), 0 0 0 4px var(--accent)';
                    activePill.style.transform = 'scale(1.05)';
                }
            }
        };

        // 2. The Upgraded UI Generator
        window.openProgramOverview = function() {
            let mainProgram = localStorage.getItem('activeProgram');
            if (activeWorkout && activeWorkout.program) mainProgram = activeWorkout.program;
            if (!mainProgram || !db[mainProgram]) return;

            let totalDays = 0;
            let doneDays = 0;
            let nextW = null, nextD = null;
            
            // Inject inline CSS to murder the scrollbar across all browsers
            let gridHtml = '<style>#overview-scroller::-webkit-scrollbar { display: none; }</style>';
            gridHtml += '<div id="overview-scroller" style="display: flex; flex-direction: column; gap: 10px; margin-top: 20px; margin-bottom: 20px; max-height: 300px; overflow-y: auto; padding-right: 2px; scrollbar-width: none; -ms-overflow-style: none;">';

            const weeks = Object.keys(db[mainProgram].weeks).sort((a,b) => a - b);
            for (let w of weeks) {
                // Wrap each week in a subtle card
                gridHtml += `<div style="background: rgba(var(--tint-rgb),0.03); border: 1px solid var(--border); border-radius: 8px; padding: 12px;">`;
                gridHtml += `<div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 800; margin-bottom: 8px; letter-spacing: 0.5px;">Week ${w}</div>`;
                gridHtml += `<div style="display: flex; gap: 8px; flex-wrap: wrap;">`;
                
                const days = Object.keys(db[mainProgram].weeks[w]).sort((a,b) => a - b);
                for (let d of days) {
                    totalDays++;
                    const isDone = completedDays[`${mainProgram}_w${w}_d${d}`];
                    
                    let bg = isDone ? 'var(--accent)' : 'rgba(var(--tint-rgb),0.05)';
                    let color = isDone ? 'var(--on-accent)' : 'var(--text-muted)';
                    let border = isDone ? '1px solid var(--accent)' : '1px solid var(--border)';
                    
                    if (isDone) {
                        doneDays++;
                    } else if (!nextW) {
                        nextW = w; 
                        nextD = d;
                        bg = 'transparent';
                        color = 'var(--accent)';
                        border = '1px dashed var(--accent)';
                    }
                    
                    // Bind the Accordion click event to the pill
                    gridHtml += `<div id="overview-pill-${w}-${d}" class="overview-day-pill" onclick="toggleOverviewDay('${mainProgram}', '${w}', '${d}')" style="width: 34px; height: 34px; border-radius: 6px; background: ${bg}; border: ${border}; color: ${color}; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; cursor: pointer; transition: 0.2s;">D${d}</div>`;
                }
                gridHtml += `</div>`;
                
                // The hidden Accordion dropdown container for this week
                gridHtml += `<div id="overview-w${w}-details" style="display: none; margin-top: 12px; padding-top: 12px; border-top: 1px dashed rgba(var(--tint-rgb),0.1);"></div>`;
                
                gridHtml += `</div>`; // End Week Card
            }
            gridHtml += `</div>`;

            const pct = totalDays > 0 ? Math.round((doneDays / totalDays) * 100) : 0;

            let modal = document.getElementById('program-overview-modal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'program-overview-modal';
                modal.style.display = 'none';
                modal.style.position = 'fixed';
                modal.style.top = '0';
                modal.style.left = '0';
                modal.style.width = '100%';
                modal.style.height = '100%';
                modal.style.background = 'rgba(0, 0, 0, 0.9)';
                modal.style.zIndex = '2500';
                modal.style.justifyContent = 'center';
                modal.style.alignItems = 'center';
                modal.style.backdropFilter = 'blur(3px)';
                document.body.appendChild(modal);
                
                modal.onclick = (e) => {
                    if(e.target === modal) modal.style.display = 'none';
                };
            }

            modal.innerHTML = `
                <div style="background: var(--input-bg); border: 2px solid var(--border); border-radius: 12px; width: 90%; max-width: 380px; padding: 24px; color: var(--text-main); display: flex; flex-direction: column; box-shadow: 0 10px 40px rgba(0,0,0,0.5);">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                        <h2 style="margin: 0; font-size: 20px; font-weight: 900; color:var(--text-main);">${db[mainProgram].name}</h2>
                        <div style="color: var(--accent); font-size: 18px; font-weight: 900;">${pct}%</div>
                    </div>
                    
                    <div style="display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 8px;">
                        <div style="color: var(--text-muted);">Progress</div>
                        <div style="font-weight: 800; color:var(--text-main);">${doneDays} / ${totalDays} Workouts</div>
                    </div>
                    
                    <div style="width: 100%; height: 8px; background: rgba(0,0,0,0.5); border-radius: 4px; overflow: hidden;">
                        <div style="width: ${pct}%; height: 100%; background: var(--accent-fill); border-radius: 4px; transition: width 0.5s ease-out;"></div>
                    </div>

                    ${gridHtml}

                    <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 5px; padding-top: 15px; border-top: 1px dashed rgba(var(--tint-rgb),0.1);">
                        <div>
                            <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase; font-weight: 800; letter-spacing: 0.5px;">Up Next</div>
                            <div style="font-size: 16px; font-weight: 900; color: var(--accent); margin-top: 2px;">W${nextW || '-'} D${nextD || '-'}</div>
                        </div>
                        <button class="action-btn" style="background: rgba(var(--tint-rgb),0.05); color: var(--text-main); border: 1px solid var(--border); margin: 0; padding: 10px 20px; font-size: 14px; width: auto;" onclick="document.getElementById('program-overview-modal').style.display='none'">Close</button>
                    </div>
                </div>
            `;
            
            modal.style.display = 'flex';
        };

        // ── Standard Warm-Up Routine (editable, persisted) ──────────────────
        const DEFAULT_WARMUP = [
            "Calf Raises",
            "Dead Bugs, Side Planks, Bird-Dog",
            "90/90 Stretch + Rotation / Pec Stretch",
            "Plank and Push-Ups",
            "KB Single-Leg DLs",
            "KB Single-Arm Rows",
            "Elevated Reverse Lunges",
            "Band Dislocates",
            "Band Y's & Pull-aparts"
        ];

        let warmupEditMode = false;

        function getWarmupItems() {
            const items = safeParse('warmupRoutine', DEFAULT_WARMUP);
            if (!Array.isArray(items)) return [...DEFAULT_WARMUP];
            // Older backups may store { text } entries instead of strings.
            return items.map(item => typeof item === 'string' ? item : String(item?.text || ''));
        }

        function saveWarmupItems(items) {
            localStorage.setItem('warmupRoutine', JSON.stringify(items));
        }

        window.renderWarmupList = function() {
            const container = document.getElementById('warmup-list');
            if (!container) return;
            const items = getWarmupItems();

            if (!warmupEditMode) {
                container.innerHTML = `
                    <div style="display:flex;justify-content:flex-end;margin-bottom:14px;">
                        <button onclick="window.toggleWarmupEdit()" style="background:none;border:1px solid rgba(var(--tint-rgb),0.12);color:var(--text-muted);border-radius:8px;padding:5px 12px;font-size:12px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:5px;">
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                            Edit
                        </button>
                    </div>
                    ${items.map((item, i) => `
                        <div class="warmup-item">
                            <span class="warmup-num">${i + 1}</span>
                            <span class="warmup-item-text">${escapeHtml(item)}</span>
                        </div>
                    `).join('')}
                `;
            } else {
                container.innerHTML = `
                    <div style="margin-bottom:12px;">
                        ${items.map((item, i) => `
                            <div class="warmup-edit-row">
                                <input class="warmup-edit-input" value="${escapeHtml(item)}"
                                    onchange="window.updateWarmupItem(${i}, this.value)" />
                                <button class="warmup-del-btn" onclick="window.deleteWarmupItem(${i})">×</button>
                            </div>
                        `).join('')}
                    </div>
                    <button onclick="window.addWarmupItem()" style="width:100%;padding:10px;background:rgba(var(--tint-rgb),0.04);border:1px dashed rgba(var(--tint-rgb),0.15);border-radius:8px;color:var(--text-muted);font-size:13px;font-weight:700;cursor:pointer;margin-bottom:12px;">+ Add Exercise</button>
                    <button onclick="window.toggleWarmupEdit()" style="width:100%;padding:10px;background: var(--accent-fill);color:var(--on-accent);border:none;border-radius:8px;font-size:13px;font-weight:800;cursor:pointer;">Done</button>
                `;
            }
        };

        window.toggleWarmupEdit = function() {
            if (warmupEditMode) {
                // Flush all input values before leaving edit mode
                const inputs = document.querySelectorAll('#warmup-list .warmup-edit-input');
                const items = getWarmupItems();
                inputs.forEach((inp, i) => { if (items[i] !== undefined) items[i] = inp.value; });
                saveWarmupItems(items);
            }
            warmupEditMode = !warmupEditMode;
            renderWarmupList();
        };

        window.updateWarmupItem = function(index, value) {
            const items = getWarmupItems();
            items[index] = value;
            saveWarmupItems(items);
        };

        window.deleteWarmupItem = function(index) {
            const items = getWarmupItems();
            items.splice(index, 1);
            saveWarmupItems(items);
            renderWarmupList();
        };

        window.addWarmupItem = function() {
            const items = getWarmupItems();
            // Flush current inputs first
            const inputs = document.querySelectorAll('#warmup-list .warmup-edit-input');
            inputs.forEach((inp, i) => { if (items[i] !== undefined) items[i] = inp.value; });
            items.push('');
            saveWarmupItems(items);
            renderWarmupList();
            // Focus the new input
            const allInputs = document.querySelectorAll('#warmup-list .warmup-edit-input');
            if (allInputs.length) allInputs[allInputs.length - 1].focus();
        };

        renderWarmupList();

        // ── Unit helpers ─────────────────────────────────────────────────────
        function getUnit()  { return localStorage.getItem('preferredUnit') || 'kg'; }
        function unitSuffix() { return getUnit(); }
        function kgDisp(kg, dec = 1) {
            if (kg === null || kg === undefined || isNaN(kg)) return '--';
            const v = getUnit() === 'lbs' ? kg * 2.2046 : kg;
            return dec === 0 ? Math.round(v) : parseFloat(v.toFixed(dec));
        }
        // The unit covers entry as well as display: load, bodyweight and 1RM fields take
        // the lifter's unit (see UNIT BOUNDARY at the top), suggestions round to pound
        // steps and the plate maths uses the pound inventory. Storage stays kg.
        window.toggleUnit = function() {
            localStorage.setItem('preferredUnit', getUnit() === 'kg' ? 'lbs' : 'kg');
            renderStats();
            renderHistory();
            if (typeof renderWorkout === 'function' && document.getElementById('workout-container')) {
                try { if (currentProgram) renderWorkout(); } catch (e) {}
            }
        };
        function ipfLevel(score) {
            if (score >= 110) return { label: 'World Class', color: 'var(--accent)' };
            if (score >= 100) return { label: 'Elite',       color: '#eab308' };
            if (score >= 85)  return { label: 'Advanced',    color: '#a78bfa' };
            if (score >= 70)  return { label: 'Intermediate',color: '#60a5fa' };
            if (score >    0) return { label: 'Beginner',    color: '#71717a' };
            return { label: 'Unranked', color: '#3f3f46' };
        }
        function fmtDuration(ms) {
            if (!ms || ms <= 0) return null;
            const m = Math.floor(ms / 60000);
            const h = Math.floor(m / 60);
            return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
        }
        function fmtShortDate(ts) {
            if (!ts) return '';
            return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' });
        }

        // ── PR Timeline toggle ────────────────────────────────────────────────
        function safePRVideoURL(value) {
            try {
                const url = new URL(String(value).trim());
                return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
            } catch (_) { return ''; }
        }

        function renderPRTimelineEl(exName, el) {
            const prHist = safeParse('prHistory', {});
            const entries = (prHist[exName] || []).slice().reverse();
            if (entries.length === 0) {
                el.innerHTML = '<div style="color:var(--text-muted);font-size:12px;padding:4px 0;">No PR progression recorded yet.</div>';
            } else {
                const safeExJS = escapeHtml(JSON.stringify(exName));
                el.innerHTML = entries.map(e => {
                    const videoUrl = safePRVideoURL(e.videoUrl);
                    const videoBtn = videoUrl
                        ? `<a class="pr-video-btn has-video" href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" title="Watch form video">▶</a>`
                        : `<button class="pr-video-btn" onclick="event.stopPropagation();window.addPRVideo(${safeExJS},${Number(e.date)})" title="Add form video">📹</button>`;
                    return `
                    <div class="pr-tl-entry">
                        <span class="pr-tl-val">${kgDisp(e.weight)} ${unitSuffix()} × ${escapeHtml(e.reps)} <span style="color:var(--text-muted);font-size:11px;">(${kgDisp(e.e1rm)} e1RM)</span></span>
                        <span style="display:flex;align-items:center;gap:6px;">
                            ${videoBtn}
                            <span class="pr-tl-date">${fmtShortDate(e.date)}</span>
                            <button onclick="event.stopPropagation();window.deletePREntry(${safeExJS},${Number(e.date)})" style="background:none;border:none;color:var(--text-muted);font-size:16px;line-height:1;cursor:pointer;padding:0;opacity:0.5;" title="Delete this PR">×</button>
                        </span>
                    </div>`;
                }).join('');
            }
        }

        // Feature 3: Save or clear video URL for a PR entry
        window.addPRVideo = function(exName, entryDate) {
            window.prVideoTargetEx = exName;
            window.prVideoTargetDate = entryDate;
            const prHist = safeParse('prHistory', {});
            const entry = (prHist[exName] || []).find(e => e.date === entryDate);
            const input = document.getElementById('pr-video-url');
            input.value = (entry && entry.videoUrl) || '';
            document.getElementById('pr-video-modal').style.display = 'flex';
            setTimeout(() => input.focus(), 50);
        };

        window.submitPRVideo = function() {
            const exName = window.prVideoTargetEx;
            const entryDate = window.prVideoTargetDate;
            const url = document.getElementById('pr-video-url').value;
            const prHist = safeParse('prHistory', {});
            if (!prHist[exName]) { document.getElementById('pr-video-modal').style.display = 'none'; return; }
            const entry = prHist[exName].find(e => e.date === entryDate);
            if (!entry) { document.getElementById('pr-video-modal').style.display = 'none'; return; }
            if (url.trim()) {
                const videoUrl = safePRVideoURL(url);
                if (!videoUrl) { showNotice('Video link', 'Enter a complete http:// or https:// video link.'); return; }
                entry.videoUrl = videoUrl;
            } else {
                delete entry.videoUrl;
            }
            localStorage.setItem('prHistory', JSON.stringify(prHist));
            document.getElementById('pr-video-modal').style.display = 'none';
            const id = 'prtl-' + encodeURIComponent(exName);
            const el = document.getElementById(id);
            if (el) renderPRTimelineEl(exName, el);
        };

        window.togglePRTimeline = function(exName) {
            const id = 'prtl-' + encodeURIComponent(exName);
            const el = document.getElementById(id);
            if (!el) return;
            const isHidden = el.style.display === 'none';
            el.style.display = isHidden ? 'block' : 'none';
            if (isHidden) renderPRTimelineEl(exName, el);
        };

        window.deletePREntry = function(exName, entryDate) {
            const prHist = safeParse('prHistory', {});
            if (!prHist[exName]) return;

            // Remove the specific entry
            prHist[exName] = prHist[exName].filter(e => e.date !== entryDate);
            localStorage.setItem('prHistory', JSON.stringify(prHist));

            // Check if this was the current best and update actualBests
            let actualBests = safeParse('actualBests', {});
            const cur = actualBests[exName];
            if (cur && cur.date === entryDate) {
                const remaining = prHist[exName];
                if (remaining.length === 0) {
                    delete actualBests[exName];
                } else {
                    const newBest = remaining.reduce((best, e) => e.e1rm > best.e1rm ? e : best, remaining[0]);
                    actualBests[exName] = { weight: newBest.weight, reps: newBest.reps, e1rm: newBest.e1rm, date: newBest.date };
                }
                localStorage.setItem('actualBests', JSON.stringify(actualBests));
                renderStats(); // Full re-render since the header card changed
            } else {
                // Just update the timeline in-place
                const id = 'prtl-' + encodeURIComponent(exName);
                const el = document.getElementById(id);
                if (el) renderPRTimelineEl(exName, el);
            }
        };


        // ── Sharing single workouts ───────────────────────────────────────────
        // A custom workout leaves the phone as a .json file (share sheet, or a download)
        // or as one line of text for a chat; "Import a workout" takes either back, plus
        // the old Base64 format ({ pid, data }). An import never replaces anything: it
        // lands on a free Custom_ id, and a name already in use gets " (2)", " (3)" ...
        const WS_ICONS = {
            share: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>',
            import: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 11 12 15 8 11"/><line x1="12" y1="2" x2="12" y2="15"/></svg>',
            close: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
        };
        function workoutExercises(prog) {
            const weeks = (prog && prog.weeks) || {};
            return Object.keys(weeks).sort((a, b) => a - b).flatMap(w =>
                Object.keys(weeks[w] || {}).sort((a, b) => a - b).flatMap(d => Array.isArray(weeks[w][d]) ? weeks[w][d] : []));
        }
        function workoutSetsLabel(ex) {
            return (ex.blocks || []).map(b => {
                const sets = Number(b.sets) || 0;
                const reps = b.durationMin ? `${b.durationMin} min` : (Number(b.reps) > 0 ? b.reps : 'AMRAP');
                return `${sets} × ${reps}`;
            }).join(', ');
        }
        function workoutSharePayload(prog) {
            return { app: 'gomu-trainer', kind: 'workout', v: 1, workout: { name: prog.name, weeks: prog.weeks } };
        }
        function workoutFileName(name) {
            const slug = String(name || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
                .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
            return `gomu-${slug || 'workout'}.json`;
        }
        // Text or file content -> { name, weeks }. Throws when it is not a workout.
        function parseSharedWorkout(text) {
            const raw = String(text || '').trim();
            let obj = null;
            try { obj = JSON.parse(raw); } catch (e) {
                try { obj = JSON.parse(decodeURIComponent(escape(atob(raw.replace(/\s+/g, ''))))); } catch (e2) { obj = null; }
            }
            const prog = obj && typeof obj === 'object' ? (obj.kind === 'workout' ? obj.workout : obj.data) : null;
            if (!prog || typeof prog.name !== 'string' || !prog.name.trim() || !isValidProgram(prog)) throw new Error('not a workout');
            return { name: prog.name.trim(), weeks: prog.weeks };
        }
        function addImportedWorkout(prog) {
            const progs = safeParse('customPrograms', {});
            const taken = new Set(Object.values(progs).map(p => p && p.name));
            let name = prog.name;
            if (taken.has(name)) {
                const base = name.replace(/ \(\d+\)$/, '');
                let n = 2;
                while (taken.has(`${base} (${n})`)) n++;
                name = `${base} (${n})`;
            }
            let stamp = Date.now(), pid = 'Custom_' + stamp;
            while (progs[pid] || db[pid]) pid = 'Custom_' + (++stamp);
            progs[pid] = { name, weeks: prog.weeks };
            localStorage.setItem('customPrograms', JSON.stringify(progs));
            db[pid] = progs[pid]; // open-able straight away, not after a restart
            return pid;
        }

        // One bottom sheet per id, built on first use. A tap on the backdrop, Escape or
        // anything marked [data-sheet-close] closes it. Used by sharing and the set note.
        function createSheet(id, labelId) {
            let el = null, timer = 0;
            const api = {
                show(html) {
                    if (!el) {
                        el = document.createElement('div');
                        el.id = id;
                        el.className = 'bottom-sheet-overlay';
                        el.innerHTML = `<div class="bottom-sheet" role="dialog" aria-modal="true" aria-labelledby="${labelId}"></div>`;
                        el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-sheet-close]')) api.close(); });
                        document.addEventListener('keydown', e => { if (e.key === 'Escape' && el.style.display === 'flex') api.close(); });
                        document.body.appendChild(el);
                    }
                    clearTimeout(timer);
                    const sheet = el.querySelector('.bottom-sheet');
                    sheet.innerHTML = '<div class="sheet-handle"></div>' + html;
                    el.style.display = 'flex';
                    requestAnimationFrame(() => el.classList.add('open'));
                    return sheet;
                },
                close() {
                    if (!el) return;
                    if (api.onClose) { const f = api.onClose; api.onClose = null; f(); }
                    el.classList.remove('open');
                    clearTimeout(timer);
                    timer = setTimeout(() => { el.style.display = 'none'; }, 300);
                }
            };
            return api;
        }
        // The app's own prompt(): one number in a bottom sheet. Resolves the typed text
        // ('' when Clear is tapped) or null when it is dismissed. Never use the browser's prompt().
        let valueSheetApi = null;
        function askValue({ title, context = '', value = '', suffix = '', placeholder = '', saveText = 'Save', clearText = '' }) {
            valueSheetApi = valueSheetApi || createSheet('value-sheet', 'vs-title');
            return new Promise(resolve => {
                let done = false;
                const finish = v => { if (done) return; done = true; valueSheetApi.onClose = null; valueSheetApi.close(); resolve(v); };
                const sheet = valueSheetApi.show(`
                    <div class="sn-head">
                        <div class="sn-titles"><h2 class="sn-title" id="vs-title">${escapeHtml(title)}</h2>${context ? `<p class="vs-context">${escapeHtml(context)}</p>` : ''}</div>
                        <button type="button" class="sn-save" data-vs="save">${escapeHtml(saveText)}</button>
                    </div>
                    <label class="vs-field"><input class="vs-input" type="text" inputmode="decimal" enterkeyhint="done" autocomplete="off" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(title)}">${suffix ? `<span class="vs-suffix">${escapeHtml(suffix)}</span>` : ''}</label>
                    <div class="sn-foot">
                        ${clearText ? `<button type="button" class="sn-remove" data-vs="clear">${escapeHtml(clearText)}</button>` : ''}
                        <button type="button" class="sn-cancel" data-sheet-close>Cancel</button>
                    </div>`);
                valueSheetApi.onClose = () => { if (!done) { done = true; resolve(null); } };
                const input = sheet.querySelector('.vs-input');
                input.value = value;
                sheet.querySelector('[data-vs="save"]').addEventListener('click', () => finish(input.value.trim()));
                const clear = sheet.querySelector('[data-vs="clear"]');
                if (clear) clear.addEventListener('click', () => finish(''));
                input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish(input.value.trim()); } });
                input.focus({ preventScroll: true });
                input.select();
            });
        }

        let wsSheetApi = null;
        function showWorkoutSheet(html) { return (wsSheetApi = wsSheetApi || createSheet('workout-share', 'ws-title')).show(html); }
        function closeWorkoutSheet() { if (wsSheetApi) wsSheetApi.close(); }
        const wsHead = title => `<div class="ws-head"><h2 class="ws-title" id="ws-title">${escapeHtml(title)}</h2><button type="button" class="ws-close" aria-label="Close" data-sheet-close>${WS_ICONS.close}</button></div>`;

        window.openWorkoutShare = function(pid) {
            const prog = safeParse('customPrograms', {})[pid];
            if (!prog) return;
            const list = workoutExercises(prog);
            const sets = list.reduce((n, ex) => n + (ex.blocks || []).reduce((m, b) => m + (Number(b.sets) || 0), 0), 0);
            const sheet = showWorkoutSheet(`${wsHead(prog.name)}
                <p class="ws-sum">${list.length} exercise${list.length === 1 ? '' : 's'}, ${sets} set${sets === 1 ? '' : 's'}</p>
                <ol class="ws-list">${list.map(ex => `<li><span class="ws-ex-name">${escapeHtml(ex.name)}</span><span class="ws-ex-sets">${escapeHtml(workoutSetsLabel(ex))}</span></li>`).join('')}</ol>
                <div class="ws-actions">
                    <button type="button" class="ws-primary" data-ws="file">${WS_ICONS.share}Share as file</button>
                    <button type="button" class="ws-secondary" data-ws="copy">Copy as text</button>
                </div>
                <p class="ws-status" role="status"></p>
                <p class="ws-hint">A file can go to Drive, WhatsApp or your files; the text fits in any chat. Either one comes back in with Import a workout.</p>`);
            const payload = workoutSharePayload(prog);
            const status = sheet.querySelector('.ws-status');
            sheet.querySelector('[data-ws="file"]').onclick = async () => {
                const fileName = workoutFileName(prog.name);
                const text = JSON.stringify(payload, null, 2);
                try {
                    if (navigator.share && navigator.canShare) {
                        const f = new File([text], fileName, { type: 'text/plain' });
                        if (navigator.canShare({ files: [f] })) {
                            await navigator.share({ files: [f], title: prog.name });
                            status.textContent = 'Shared.';
                            return;
                        }
                    }
                } catch (err) {
                    if (err.name === 'AbortError') return; // the lifter closed the share sheet
                }
                const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
                const a = document.createElement('a');
                a.href = url; a.download = fileName;
                document.body.appendChild(a); a.click(); a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
                status.textContent = `Saved to Downloads as ${fileName}.`;
            };
            const copyBtn = sheet.querySelector('[data-ws="copy"]');
            copyBtn.onclick = async () => {
                const text = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
                try {
                    await navigator.clipboard.writeText(text);
                    copyBtn.textContent = 'Copied';
                    status.textContent = 'Paste it in a chat or a note.';
                    setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy as text'; }, 2500);
                } catch (e) {
                    // Clipboard blocked: hand the text over to select by hand.
                    status.textContent = 'Copying was blocked. Select the text below and copy it.';
                    const box = document.createElement('textarea');
                    box.className = 'ws-paste'; box.readOnly = true; box.value = text;
                    status.after(box); box.focus(); box.select();
                }
            };
            sheet.querySelector('[data-ws="file"]').focus({ preventScroll: true });
        };

        window.openWorkoutImport = function() {
            const sheet = showWorkoutSheet(`${wsHead('Import a workout')}
                <label class="ws-primary ws-file">${WS_ICONS.import}Choose a file<input type="file" accept=".json,application/json,text/plain"></label>
                <p class="ws-or">Or paste the text from Copy as text</p>
                <textarea class="ws-paste" rows="4" aria-label="Shared workout text" spellcheck="false" autocapitalize="off"></textarea>
                <button type="button" class="ws-secondary ws-wide" data-ws="import">Import</button>
                <p class="ws-error" role="alert" hidden></p>`);
            const error = sheet.querySelector('.ws-error');
            const take = text => {
                let prog;
                try { prog = parseSharedWorkout(text); } catch (e) {
                    error.textContent = 'This is not a Gomu workout. Pick the .json file that was shared, or paste the whole text.';
                    error.hidden = false;
                    return;
                }
                const pid = addImportedWorkout(prog);
                closeWorkoutSheet();
                updateLibraryUI();
                const folder = document.getElementById('custom-folder');
                if (folder) folder.open = true;
                const card = document.querySelector(`#custom-folder-content .program-card[data-program-id="${CSS.escape(pid)}"]`);
                if (card) { card.classList.add('ws-new'); card.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
            };
            sheet.querySelector('input[type="file"]').onchange = async e => {
                const f = e.target.files && e.target.files[0];
                if (!f) return;
                take(f.size > 2e6 ? '' : await f.text());
            };
            sheet.querySelector('[data-ws="import"]').onclick = () => take(sheet.querySelector('.ws-paste').value);
            sheet.querySelector('.ws-paste').addEventListener('input', () => { error.hidden = true; });
        };


        // Boot: the session key first (page reload), then the password remembered on this
        // device (cold start). While either is tried the login card shows "Unlocking"
        // instead of an empty password field; with neither, the form is simply there.
        (async () => {
            const loginScreen = document.getElementById('login-screen');
            let cachedKey = sessionStorage.getItem('gomu_key');
            if (loginScreen && (cachedKey || stayUnlockedOn())) loginScreen.classList.add('unlocking');
            try {
                if (!cachedKey && stayUnlockedOn()) cachedKey = await recallPassword();
                if (cachedKey) await bootWithPassword(cachedKey, true);
            } finally {
                if (loginScreen) loginScreen.classList.remove('unlocking');
            }
        })();
