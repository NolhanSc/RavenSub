(function () {
    if (window.__ravenSubLoaded) return;
    window.__ravenSubLoaded = true;

    let subs = [];
    let activeName = '';
    let offset = 0;
    let prefs = { fontSize: 28, bottomPct: 10, color: '#ffffff', bgBox: false, autoNext: true, showHudTimer: false };
    let tempBannerUntil = 0;
    let tempBannerText = '';
    let lastUrl = location.href.split('#')[0];
    let lastTitle = document.title.trim();
    let lastDomSignature = '';
    let lastVideoSrc = '';
    let autoNextTriggered = false;
    let lastPublishedAt = 0;

    const isTopFrame = window === window.top;

    const wrapper = document.createElement('div');
    wrapper.id = 'ravensub-wrapper';
    Object.assign(wrapper.style, {
        position: 'fixed',
        bottom: '10%',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483647',
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        maxWidth: '88%',
        userSelect: 'none'
    });

    const overlay = document.createElement('div');
    overlay.id = 'ravensub-overlay';
    Object.assign(overlay.style, {
        textAlign: 'center',
        fontFamily: 'Arial, Helvetica, sans-serif',
        fontSize: '28px',
        fontWeight: 'bold',
        lineHeight: '1.35',
        color: '#ffffff',
        textShadow: '0px 0px 6px #000, 0px 0px 12px #000, 2px 2px 4px #000, -2px -2px 4px #000',
        padding: '6px 14px',
        borderRadius: '6px',
        whiteSpace: 'pre-line'
    });

    const hudBadge = document.createElement('div');
    hudBadge.id = 'ravensub-hud-timer';
    Object.assign(hudBadge.style, {
        marginTop: '4px',
        padding: '2px 9px',
        borderRadius: '99px',
        background: 'rgba(10, 18, 26, 0.78)',
        border: '1px solid rgba(56, 217, 245, 0.35)',
        color: '#cbe7f8',
        fontFamily: 'Consolas, monospace',
        fontSize: '11px',
        display: 'none'
    });

    wrapper.appendChild(overlay);
    wrapper.appendChild(hudBadge);

    function formatHudTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) sec = 0;
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = Math.floor(sec % 60);
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function applyVisualPrefs() {
        wrapper.style.bottom = `${prefs.bottomPct}%`;
        overlay.style.fontSize = `${prefs.fontSize}px`;
        overlay.style.color = prefs.color;
        overlay.style.backgroundColor = prefs.bgBox && overlay.innerText ? 'rgba(0, 0, 0, 0.78)' : 'transparent';
    }

    function showTemp(msg) {
        tempBannerText = msg;
        tempBannerUntil = Date.now() + 2600;
    }

    function parseTime(t) {
        const clean = t.trim().replace(',', '.');
        const parts = clean.split(':').map(Number);
        if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
        if (parts.length === 2) return parts[0] * 60 + parts[1];
        return 0;
    }

    function parseSubtitles(rawText, filename) {
        if (!rawText) return [];
        const text = rawText.replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
        const isASS = /\.(ass|ssa)$/i.test(filename) || text.includes('[Events]');

        if (isASS) {
            return text
                .split('\n')
                .filter((l) => l.startsWith('Dialogue:'))
                .map((line) => {
                    const parts = line.split(',');
                    if (parts.length < 10) return null;
                    const start = parseTime(parts[1]);
                    const end = parseTime(parts[2]);
                    const content = parts
                        .slice(9)
                        .join(',')
                        .replace(/\{[^}]*\}/g, '')
                        .replace(/\\N/gi, '\n')
                        .trim();
                    return content ? { start, end, text: content } : null;
                })
                .filter(Boolean);
        }

        return text
            .split(/\n\s*\n/)
            .map((block) => {
                const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
                const timeIdx = lines.findIndex((l) => l.includes('-->'));
                if (timeIdx === -1) return null;
                const times = lines[timeIdx].split('-->');
                if (times.length < 2) return null;
                const content = lines
                    .slice(timeIdx + 1)
                    .join('\n')
                    .replace(/<[^>]*>/g, '')
                    .trim();
                return content ? { start: parseTime(times[0]), end: parseTime(times[1]), text: content } : null;
            })
            .filter(Boolean);
    }

    function getEpisodeDomSignature() {
        const headings = Array.from(document.querySelectorAll('h1, h2, .active, [aria-current="true"]'))
            .map((el) => el.textContent.trim())
            .filter((t) => t.length > 0 && t.length < 120)
            .slice(0, 6);
        return headings.join('|');
    }

    function switchToNextEpisode(reason) {
        chrome.storage.local.get(['ravenSubLibrary', 'ravenSubActive', 'ravenSubPrefs', 'ravenSubLastSwitch'], (res) => {
            if (chrome.runtime.lastError) return;
            const now = Date.now();
            if (res.ravenSubLastSwitch && now - res.ravenSubLastSwitch < 4000) return;

            const p = { ...prefs, ...(res.ravenSubPrefs || {}) };
            const current = res.ravenSubActive || activeName;
            if (!p.autoNext || !current) return;

            const lib = res.ravenSubLibrary || {};
            const names = Object.keys(lib).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            const idx = names.indexOf(current);
            if (idx !== -1 && idx + 1 < names.length) {
                const nextEp = names[idx + 1];
                chrome.storage.local.set({ ravenSubActive: nextEp, ravenSubLastSwitch: now }, () => {
                    showTemp(`Épisode suivant (${reason}) : ${nextEp.replace(/\.(srt|vtt|ass|ssa)$/i, '')}`);
                });
            }
        });
    }

    function syncState(announce = false) {
        chrome.storage.local.get(
            ['ravenSubLibrary', 'ravenSubActive', 'ravenSubOffsets', 'ravenSubPrefs'],
            (res) => {
                if (chrome.runtime.lastError) return;
                prefs = { ...prefs, ...(res.ravenSubPrefs || {}) };
                const lib = res.ravenSubLibrary || {};
                const active = res.ravenSubActive || '';
                const offsets = res.ravenSubOffsets || {};

                if (active && lib[active]) {
                    const changedFile = active !== activeName;
                    activeName = active;
                    subs = parseSubtitles(lib[active], active);
                    offset = offsets[active] || 0;
                    if (changedFile) autoNextTriggered = false;
                    if (announce || changedFile) {
                        showTemp(`RavenSub : ${active.replace(/\.(srt|vtt|ass|ssa)$/i, '').slice(0, 42)}`);
                    }
                } else {
                    activeName = '';
                    subs = [];
                    overlay.innerText = '';
                }
                applyVisualPrefs();
            }
        );
    }

    if (isTopFrame) {
        chrome.storage.local.get(['ravenSubLastUrl', 'ravenSubLastTitle', 'ravenSubActive', 'ravenSubPrefs'], (res) => {
            if (chrome.runtime.lastError) return;
            const currentUrl = location.href.split('#')[0];
            const currentTitle = document.title.trim();
            const prevUrl = res.ravenSubLastUrl || '';
            const prevTitle = res.ravenSubLastTitle || '';
            const p = { ...prefs, ...(res.ravenSubPrefs || {}) };

            if (res.ravenSubActive && p.autoNext) {
                const urlChanged = prevUrl && prevUrl !== currentUrl;
                const titleChanged = prevTitle && currentTitle && prevTitle !== currentTitle;
                try {
                    if ((urlChanged || titleChanged) && new URL(prevUrl || currentUrl).hostname === new URL(currentUrl).hostname) {
                        switchToNextEpisode('nouvelle page');
                    }
                } catch (e) { }
            }
            chrome.storage.local.set({ ravenSubLastUrl: currentUrl, ravenSubLastTitle: currentTitle });
        });

        window.addEventListener('popstate', () => {
            const currentUrl = location.href.split('#')[0];
            if (currentUrl !== lastUrl) {
                lastUrl = currentUrl;
                chrome.storage.local.set({ ravenSubLastUrl: currentUrl });
                switchToNextEpisode('navigation');
            }
        });
    }

    document.addEventListener('dragover', (e) => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
    });

    document.addEventListener('drop', async (e) => {
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        const file = e.dataTransfer.files[0];
        if (!/\.(srt|vtt|ass|ssa)$/i.test(file.name)) return;
        e.preventDefault();

        const buffer = await file.arrayBuffer();
        let content = '';
        try {
            content = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
        } catch {
            content = new TextDecoder('windows-1252').decode(buffer);
        }

        chrome.storage.local.get(['ravenSubLibrary'], (res) => {
            const lib = res.ravenSubLibrary || {};
            lib[file.name] = content;
            chrome.storage.local.set({ ravenSubLibrary: lib, ravenSubActive: file.name }, () => {
                syncState(true);
            });
        });
    });

    document.addEventListener('keydown', (e) => {
        if (!subs.length) return;
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;

        if (e.ctrlKey && e.key === 'ArrowUp') {
            e.preventDefault();
            prefs.fontSize = Math.min(68, prefs.fontSize + 4);
            chrome.storage.local.set({ ravenSubPrefs: prefs });
            showTemp(`Taille : ${prefs.fontSize}px`);
        } else if (e.ctrlKey && e.key === 'ArrowDown') {
            e.preventDefault();
            prefs.fontSize = Math.max(16, prefs.fontSize - 4);
            chrome.storage.local.set({ ravenSubPrefs: prefs });
            showTemp(`Taille : ${prefs.fontSize}px`);
        } else if (e.key === '+' || e.key === '=') {
            offset = Math.round((offset + 0.5) * 10) / 10;
            chrome.storage.local.get(['ravenSubOffsets'], (res) => {
                const offsets = res.ravenSubOffsets || {};
                offsets[activeName] = offset;
                chrome.storage.local.set({ ravenSubOffsets: offsets });
            });
            showTemp(`Décalage : +${offset.toFixed(1)}s`);
        } else if (e.key === '-') {
            offset = Math.round((offset - 0.5) * 10) / 10;
            chrome.storage.local.get(['ravenSubOffsets'], (res) => {
                const offsets = res.ravenSubOffsets || {};
                offsets[activeName] = offset;
                chrome.storage.local.set({ ravenSubOffsets: offsets });
            });
            showTemp(`Décalage : ${offset.toFixed(1)}s`);
        }
    });

    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'SYNC_STATE') syncState(false);
    });

    chrome.storage.onChanged.addListener((changes) => {
        const keys = Object.keys(changes);
        if (keys.length === 1 && keys[0] === 'ravenSubLiveStatus') return;
        syncState(false);
    });

    function findAllVideos(root = document) {
        const found = Array.from(root.querySelectorAll('video'));
        for (const el of root.querySelectorAll('*')) {
            if (el.shadowRoot) found.push(...findAllVideos(el.shadowRoot));
        }
        return found;
    }

    let frameCounter = 0;

    function renderLoop() {
        frameCounter++;

        if (isTopFrame) {
            const currentUrl = location.href.split('#')[0];
            if (currentUrl !== lastUrl) {
                lastUrl = currentUrl;
                chrome.storage.local.set({ ravenSubLastUrl: currentUrl });
                switchToNextEpisode('navigation');
            }

            const currentTitle = document.title.trim();
            if (currentTitle && currentTitle !== lastTitle) {
                lastTitle = currentTitle;
                chrome.storage.local.set({ ravenSubLastTitle: currentTitle });
                switchToNextEpisode('changement de titre');
            }

            if (frameCounter % 60 === 0) {
                const sig = getEpisodeDomSignature();
                if (sig && lastDomSignature && sig !== lastDomSignature) {
                    switchToNextEpisode('changement d’épisode');
                }
                if (sig) lastDomSignature = sig;
            }
        }

        const videos = findAllVideos();
        const video = videos.find((v) => !v.paused && v.readyState > 0) || videos[0];

        if (video) {
            const target = document.fullscreenElement || document.body || document.documentElement;
            if (target && !target.contains(wrapper)) target.appendChild(wrapper);

            const currentSrc = video.currentSrc || video.src || '';
            if (currentSrc && lastVideoSrc && currentSrc !== lastVideoSrc) {
                switchToNextEpisode('nouvelle vidéo');
            }
            if (currentSrc) lastVideoSrc = currentSrc;

            const nearEnd = video.duration > 30 && video.currentTime >= video.duration - 1.5;
            if ((video.ended || nearEnd) && !autoNextTriggered) {
                autoNextTriggered = true;
                switchToNextEpisode('fin vidéo');
            }

            const t = video.currentTime + offset;
            const current = subs.length ? subs.find((s) => t >= s.start && t <= s.end) : null;
            const activeSubText = current ? current.text : '';

            const now = Date.now();
            if (now - lastPublishedAt >= 150) {
                lastPublishedAt = now;
                chrome.storage.local.set({
                    ravenSubLiveStatus: {
                        hasVideo: true,
                        currentTime: video.currentTime || 0,
                        duration: Number.isFinite(video.duration) ? video.duration : 0,
                        paused: video.paused,
                        currentSub: activeSubText,
                        subCount: subs.length,
                        updatedAt: now
                    }
                });
            }

            if (now < tempBannerUntil) {
                overlay.innerText = tempBannerText;
            } else if (overlay.innerText !== activeSubText) {
                overlay.innerText = activeSubText;
            }

            overlay.style.backgroundColor =
                prefs.bgBox && overlay.innerText ? 'rgba(0, 0, 0, 0.78)' : 'transparent';

            if (prefs.showHudTimer) {
                hudBadge.style.display = 'block';
                const sign = offset >= 0 ? '+' : '';
                hudBadge.textContent = `RavenSub • ${formatHudTime(video.currentTime)} (${sign}${offset.toFixed(1)}s)`;
            } else {
                hudBadge.style.display = 'none';
            }
        }

        requestAnimationFrame(renderLoop);
    }

    syncState(false);
    requestAnimationFrame(renderLoop);
})();