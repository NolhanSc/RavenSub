(function () {
    if (window.__ravenSubLoaded) return;
    window.__ravenSubLoaded = true;

    let subs = [];
    let offset = 0;
    let fontSize = 28;
    let tempBannerUntil = 0;
    let tempBannerText = '';

    const overlay = document.createElement('div');
    overlay.id = 'ravensub-overlay';
    Object.assign(overlay.style, {
        position: 'fixed',
        bottom: '10%',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        pointerEvents: 'none',
        textAlign: 'center',
        width: '88%',
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: fontSize + 'px',
        fontWeight: 'bold',
        lineHeight: '1.35',
        color: '#ffffff',
        textShadow: '0px 0px 6px #000, 0px 0px 12px #000, 2px 2px 4px #000, -2px -2px 4px #000',
        padding: '6px 12px',
        userSelect: 'none'
    });

    function applyFontSize(size) {
        fontSize = Math.max(16, Math.min(64, size || 28));
        overlay.style.fontSize = fontSize + 'px';
    }

    function parseTime(t) {
        const clean = t.trim().replace('.', ',');
        const [hms, ms] = clean.split(',');
        const parts = hms.split(':').map(Number);
        if (parts.length !== 3) return 0;
        return parts[0] * 3600 + parts[1] * 60 + parts[2] + (Number(ms) || 0) / 1000;
    }

    function parseSRT(text) {
        return text
            .replace(/^\uFEFF/, '')
            .replace(/\r/g, '')
            .trim()
            .split(/\n\s*\n/)
            .map((block) => {
                const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
                const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
                if (timeLineIdx === -1) return null;
                const times = lines[timeLineIdx].split('-->');
                if (times.length < 2) return null;
                return {
                    start: parseTime(times[0]),
                    end: parseTime(times[1]),
                    text: lines.slice(timeLineIdx + 1).join('\n').replace(/<[^>]*>/g, '')
                };
            })
            .filter(Boolean);
    }

    function showTemp(msg) {
        tempBannerText = msg;
        tempBannerUntil = Date.now() + 2000;
    }

    function syncFromStorage() {
        chrome.storage.local.get(['ravenSubLibrary', 'ravenSubActive', 'ravenSubFontSize'], (res) => {
            if (res.ravenSubFontSize) applyFontSize(res.ravenSubFontSize);
            const lib = res.ravenSubLibrary || {};
            const active = res.ravenSubActive || '';
            if (active && lib[active]) {
                subs = parseSRT(lib[active]);
                offset = 0;
                showTemp(`RavenSub : ${active.replace(/\.srt$/i, '').slice(0, 40)} (${subs.length} lignes)`);
            } else {
                subs = [];
                overlay.innerText = '';
            }
        });
    }

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'LOAD_SUB' || msg.type === 'CLEAR_SUB') {
            syncFromStorage();
        } else if (msg.type === 'OFFSET' && subs.length) {
            offset += msg.delta;
            showTemp(`Décalage : ${offset >= 0 ? '+' : ''}${offset.toFixed(1)}s`);
        } else if (msg.type === 'FONT_SIZE') {
            applyFontSize(msg.size);
            showTemp(`Taille : ${fontSize}px`);
        }
    });

    chrome.storage.onChanged.addListener((changes) => {
        if (changes.ravenSubActive || changes.ravenSubLibrary) {
            syncFromStorage();
        }
        if (changes.ravenSubFontSize) {
            applyFontSize(changes.ravenSubFontSize.newValue);
        }
    });

    document.addEventListener('keydown', (e) => {
        if (!subs.length) return;
        if (e.ctrlKey && e.key === 'ArrowUp') {
            e.preventDefault();
            applyFontSize(fontSize + 4);
            chrome.storage.local.set({ ravenSubFontSize: fontSize });
            showTemp(`Taille : ${fontSize}px`);
        } else if (e.ctrlKey && e.key === 'ArrowDown') {
            e.preventDefault();
            applyFontSize(fontSize - 4);
            chrome.storage.local.set({ ravenSubFontSize: fontSize });
            showTemp(`Taille : ${fontSize}px`);
        } else if (e.key === '+' || e.key === '=') {
            offset += 0.5;
            showTemp(`Décalage : +${offset.toFixed(1)}s`);
        } else if (e.key === '-') {
            offset -= 0.5;
            showTemp(`Décalage : ${offset.toFixed(1)}s`);
        }
    });

    function renderLoop() {
        const videos = Array.from(document.querySelectorAll('video'));
        const video = videos.find((v) => !v.paused && v.readyState > 0) || videos[0];

        if (video) {
            const target = document.fullscreenElement || document.body || document.documentElement;
            if (target && !target.contains(overlay)) {
                target.appendChild(overlay);
            }

            if (Date.now() < tempBannerUntil) {
                overlay.innerText = tempBannerText;
            } else if (subs.length) {
                const t = video.currentTime + offset;
                const current = subs.find((s) => t >= s.start && t <= s.end);
                const nextText = current ? current.text : '';
                if (overlay.innerText !== nextText) {
                    overlay.innerText = nextText;
                }
            } else if (overlay.innerText !== '') {
                overlay.innerText = '';
            }
        }

        requestAnimationFrame(renderLoop);
    }

    syncFromStorage();
    requestAnimationFrame(renderLoop);
})();