(function () {
    if (window.__ravenSubLoaded) return;
    window.__ravenSubLoaded = true;

    let subs = [];
    let activeName = '';
    let offset = 0;
    let prefs = { enabled: true, fontSize: 28, bottomPct: 10, color: '#ffffff', bgBox: false, autoNext: false, showHudTimer: false };
    let tempBannerUntil = 0;
    let tempBannerText = '';
    let lastPublishedAt = 0;
    let lastPublishedPaused = null;
    let pickerActive = false;

    // Caches de performance
    let cachedVideo = null;
    let lastVideoScanAt = 0;
    let lastSubIdx = 0;
    let lastHudSecond = -1;

    const isTopFrame = window === window.top;
    const siteHost = location.hostname;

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

    function setPausedVisualState(paused) {
        if (paused) {
            if (!wrapper.hasAttribute('hidden')) {
                wrapper.setAttribute('hidden', 'true');
                wrapper.style.setProperty('display', 'none', 'important');
                wrapper.style.setProperty('visibility', 'hidden', 'important');
                wrapper.style.setProperty('opacity', '0', 'important');
                overlay.innerText = '';
                overlay.style.backgroundColor = 'transparent';
                hudBadge.style.display = 'none';
            }
        } else if (wrapper.hasAttribute('hidden')) {
            wrapper.removeAttribute('hidden');
            wrapper.style.setProperty('display', 'flex', 'important');
            wrapper.style.setProperty('visibility', 'visible', 'important');
            wrapper.style.setProperty('opacity', '1', 'important');
        }
    }

    function applyVisualPrefs() {
        if (prefs.enabled === false) {
            setPausedVisualState(true);
            return;
        }
        setPausedVisualState(false);
        wrapper.style.bottom = `${prefs.bottomPct}%`;
        overlay.style.fontSize = `${prefs.fontSize}px`;
        overlay.style.color = prefs.color;
        overlay.style.backgroundColor = prefs.bgBox && overlay.innerText ? 'rgba(0, 0, 0, 0.78)' : 'transparent';
    }

    function showTemp(msg) {
        tempBannerText = msg;
        tempBannerUntil = Date.now() + 3000;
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

    // Recherche O(1) amortie : vérifie d'abord la réplique courante et la suivante avant de rebasculer sur une recherche binaire
    function findActiveSubtitle(t) {
        const len = subs.length;
        if (!len) return '';

        if (lastSubIdx >= 0 && lastSubIdx < len) {
            const cur = subs[lastSubIdx];
            if (t >= cur.start && t <= cur.end) return cur.text;

            if (lastSubIdx + 1 < len) {
                const next = subs[lastSubIdx + 1];
                if (t > cur.end && t < next.start) return '';
                if (t >= next.start && t <= next.end) {
                    lastSubIdx++;
                    return next.text;
                }
            }
        }

        // Recherche binaire si l'utilisateur a avancé/reculé dans la barre de temps
        let lo = 0;
        let hi = len - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const s = subs[mid];
            if (t < s.start) {
                hi = mid - 1;
            } else if (t > s.end) {
                lo = mid + 1;
            } else {
                lastSubIdx = mid;
                return s.text;
            }
        }
        lastSubIdx = Math.max(0, Math.min(len - 1, lo));
        return '';
    }

    function buildCssSelector(el) {
        if (!el || el.nodeType !== 1) return '';
        if (el.id && !/^\d/.test(el.id) && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) {
            return `#${CSS.escape(el.id)}`;
        }

        const path = [];
        let current = el;
        while (current && current.nodeType === 1 && current !== document.body && current !== document.documentElement) {
            let selector = current.tagName.toLowerCase();
            if (current.id && !/^\d/.test(current.id)) {
                selector += `#${CSS.escape(current.id)}`;
                path.unshift(selector);
                break;
            }

            const stableClasses = Array.from(current.classList || []).filter(
                (c) => c.length > 1 && !/^(active|selected|current|focus|hover|open|show|is-)/i.test(c)
            );
            if (stableClasses.length > 0 && stableClasses.length <= 2) {
                const classSel = `${selector}.${stableClasses.map((c) => CSS.escape(c)).join('.')}`;
                if (document.querySelectorAll(classSel).length === 1) {
                    path.unshift(classSel);
                    break;
                }
            }

            const siblings = current.parentElement
                ? Array.from(current.parentElement.children).filter((c) => c.tagName === current.tagName)
                : [];
            if (siblings.length > 1) {
                const idx = siblings.indexOf(current) + 1;
                selector += `:nth-of-type(${idx})`;
            }
            path.unshift(selector);
            current = current.parentElement;
        }
        return path.join(' > ');
    }

    function extractCleanText(el) {
        if (!el) return '';
        return (el.innerText || el.textContent || el.value || '').replace(/\s+/g, ' ').trim();
    }

    let hoverBox = null;
    let pickerBanner = null;
    let hoveredElement = null;

    function stopElementPicker() {
        pickerActive = false;
        hoveredElement = null;
        if (hoverBox) { hoverBox.remove(); hoverBox = null; }
        if (pickerBanner) { pickerBanner.remove(); pickerBanner = null; }
        document.removeEventListener('mousemove', onPickerMove, true);
        document.removeEventListener('mousedown', blockEvent, true);
        document.removeEventListener('mouseup', blockEvent, true);
        document.removeEventListener('click', onPickerClick, true);
        document.removeEventListener('keydown', onPickerKey, true);
    }

    function blockEvent(e) {
        if (!pickerActive) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
    }

    function onPickerMove(e) {
        if (!pickerActive || !hoverBox) return;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (!el || el === hoverBox || el === pickerBanner || wrapper.contains(el)) return;
        hoveredElement = el;
        const rect = el.getBoundingClientRect();
        Object.assign(hoverBox.style, {
            display: 'block',
            top: `${rect.top}px`,
            left: `${rect.left}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`
        });
        const preview = extractCleanText(el).slice(0, 35);
        if (pickerBanner) {
            pickerBanner.textContent = preview
                ? `🎯 Cible : « ${preview} » — Clique pour valider (Échap = annuler)`
                : '🎯 Survole le texte ou numéro de l’épisode (Échap = annuler)';
        }
    }

    function onPickerKey(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            stopElementPicker();
            showTemp('Pointeur annulé');
        }
    }

    function onPickerClick(e) {
        if (!pickerActive) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();

        const targetEl = hoveredElement || document.elementFromPoint(e.clientX, e.clientY);
        stopElementPicker();
        if (!targetEl) return;

        const selector = buildCssSelector(targetEl);
        const textValue = extractCleanText(targetEl);
        if (!selector || !textValue) {
            showTemp('Élément vide : clique sur un texte d’épisode');
            return;
        }

        chrome.storage.local.get(['ravenSubPickers', 'ravenSubPrefs'], (res) => {
            const pickers = res.ravenSubPickers || {};
            const updatedPrefs = { ...prefs, ...(res.ravenSubPrefs || {}), enabled: true, autoNext: true };
            pickers[siteHost] = { selector, lastText: textValue };
            prefs = updatedPrefs;

            chrome.storage.local.set({ ravenSubPickers: pickers, ravenSubPrefs: updatedPrefs }, () => {
                applyVisualPrefs();
                showTemp(`Cible mémorisée : « ${textValue.slice(0, 34)} »`);
            });
        });
    }

    function startElementPicker() {
        if (!isTopFrame) return;
        stopElementPicker();
        pickerActive = true;

        hoverBox = document.createElement('div');
        Object.assign(hoverBox.style, {
            position: 'fixed',
            zIndex: '2147483646',
            pointerEvents: 'none',
            border: '2px solid #38d9f5',
            background: 'rgba(56, 217, 245, 0.22)',
            borderRadius: '4px',
            boxShadow: '0 0 14px rgba(56, 217, 245, 0.6)',
            display: 'none',
            transition: 'all 0.05s ease-out'
        });

        pickerBanner = document.createElement('div');
        Object.assign(pickerBanner.style, {
            position: 'fixed',
            top: '16px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: '2147483647',
            background: '#0d1822',
            border: '1.5px solid #38d9f5',
            color: '#e6f4fc',
            padding: '8px 18px',
            borderRadius: '99px',
            fontFamily: 'Segoe UI, sans-serif',
            fontSize: '13px',
            fontWeight: '600',
            boxShadow: '0 6px 24px rgba(0,0,0,0.7)',
            pointerEvents: 'none',
            whiteSpace: 'nowrap'
        });
        pickerBanner.textContent = '🎯 Clique sur le texte ou numéro de l’épisode (Échap = annuler)';

        document.documentElement.appendChild(hoverBox);
        document.documentElement.appendChild(pickerBanner);

        document.addEventListener('mousemove', onPickerMove, true);
        document.addEventListener('mousedown', blockEvent, true);
        document.addEventListener('mouseup', blockEvent, true);
        document.addEventListener('click', onPickerClick, true);
        document.addEventListener('keydown', onPickerKey, true);
    }

    function switchToNextEpisode(newTextLabel) {
        if (prefs.enabled === false) return;
        chrome.storage.local.get(['ravenSubLibrary', 'ravenSubActive', 'ravenSubPrefs', 'ravenSubLastSwitch'], (res) => {
            if (chrome.runtime.lastError) return;
            const now = Date.now();
            if (res.ravenSubLastSwitch && now - res.ravenSubLastSwitch < 3000) return;

            const p = { ...prefs, ...(res.ravenSubPrefs || {}) };
            const current = res.ravenSubActive || activeName;
            if (p.enabled === false || !p.autoNext || !current) return;

            const lib = res.ravenSubLibrary || {};
            const names = Object.keys(lib).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            const idx = names.indexOf(current);
            if (idx !== -1 && idx + 1 < names.length) {
                const nextEp = names[idx + 1];
                chrome.storage.local.set({ ravenSubActive: nextEp, ravenSubLastSwitch: now }, () => {
                    showTemp(`Épisode suivant (${newTextLabel.slice(0, 22)}) → ${nextEp.replace(/\.(srt|vtt|ass|ssa)$/i, '')}`);
                });
            }
        });
    }

    function checkPickedElementChange() {
        if (!isTopFrame || prefs.enabled === false) return;
        chrome.storage.local.get(['ravenSubPickers', 'ravenSubPrefs'], (res) => {
            if (chrome.runtime.lastError) return;
            const p = { ...prefs, ...(res.ravenSubPrefs || {}) };
            if (p.enabled === false || !p.autoNext) return;

            const pickers = res.ravenSubPickers || {};
            const siteData = pickers[siteHost];
            if (!siteData || !siteData.selector) return;

            let el = null;
            try {
                el = document.querySelector(siteData.selector);
            } catch (e) {
                return;
            }
            if (!el) return;

            const currentText = extractCleanText(el);
            if (currentText && siteData.lastText && currentText !== siteData.lastText) {
                pickers[siteHost] = { selector: siteData.selector, lastText: currentText };
                chrome.storage.local.set({ ravenSubPickers: pickers }, () => {
                    switchToNextEpisode(currentText);
                });
            }
        });
    }

    function syncState(announce = false) {
        chrome.storage.local.get(
            ['ravenSubLibrary', 'ravenSubActive', 'ravenSubOffsets', 'ravenSubPrefs'],
            (res) => {
                if (chrome.runtime.lastError) return;
                const wasEnabled = prefs.enabled !== false;
                prefs = { ...prefs, ...(res.ravenSubPrefs || {}) };
                const nowEnabled = prefs.enabled !== false;
                const lib = res.ravenSubLibrary || {};
                const active = res.ravenSubActive || '';
                const offsets = res.ravenSubOffsets || {};

                if (!nowEnabled) {
                    setPausedVisualState(true);
                    return;
                }

                if (active && lib[active]) {
                    const changedFile = active !== activeName;
                    activeName = active;
                    subs = parseSubtitles(lib[active], active);
                    offset = offsets[active] || 0;
                    lastSubIdx = 0;
                    if (announce || changedFile || (!wasEnabled && nowEnabled)) {
                        showTemp(`RavenSub : ${active.replace(/\.(srt|vtt|ass|ssa)$/i, '').slice(0, 42)}`);
                    }
                } else {
                    activeName = '';
                    subs = [];
                    lastSubIdx = 0;
                    overlay.innerText = '';
                }
                applyVisualPrefs();
            }
        );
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

        chrome.storage.local.get(['ravenSubLibrary', 'ravenSubPrefs'], (res) => {
            const lib = res.ravenSubLibrary || {};
            const updatedPrefs = { ...prefs, ...(res.ravenSubPrefs || {}), enabled: true };
            lib[file.name] = content;
            chrome.storage.local.set({ ravenSubLibrary: lib, ravenSubActive: file.name, ravenSubPrefs: updatedPrefs }, () => {
                syncState(true);
            });
        });
    });

    document.addEventListener('keydown', (e) => {
        if (pickerActive || prefs.enabled === false || !subs.length) return;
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

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg.type === 'PING') {
            sendResponse({ ok: true });
        } else if (msg.type === 'SYNC_STATE') {
            syncState(false);
        } else if (msg.type === 'START_ELEMENT_PICKER') {
            startElementPicker();
            sendResponse({ started: true });
        }
    });

    chrome.storage.onChanged.addListener((changes) => {
        const keys = Object.keys(changes);
        if (keys.length === 1 && keys[0] === 'ravenSubLiveStatus') return;
        if (changes.ravenSubPrefs && changes.ravenSubPrefs.newValue) {
            prefs = { ...prefs, ...changes.ravenSubPrefs.newValue };
            if (prefs.enabled === false) {
                setPausedVisualState(true);
                return;
            }
        }
        syncState(false);
    });

    // Recherche légère : direct querySelector('video') d'abord, Shadow DOM seulement toutes les 2s si introuvable
    function getActiveVideo(now) {
        if (cachedVideo && cachedVideo.isConnected && cachedVideo.readyState > 0) {
            return cachedVideo;
        }

        const direct = document.querySelector('video');
        if (direct) {
            cachedVideo = direct;
            return direct;
        }

        if (now - lastVideoScanAt < 2000) return null;
        lastVideoScanAt = now;

        const stack = [document.body || document.documentElement];
        while (stack.length) {
            const node = stack.pop();
            if (!node) continue;
            if (node.tagName === 'VIDEO') {
                cachedVideo = node;
                return node;
            }
            if (node.shadowRoot) stack.push(node.shadowRoot);
            const children = node.children;
            if (children) {
                for (let i = 0; i < children.length; i++) stack.push(children[i]);
            }
        }
        return null;
    }

    let frameCounter = 0;

    function renderLoop() {
        frameCounter++;

        if (prefs.enabled === false) {
            setPausedVisualState(true);
            requestAnimationFrame(renderLoop);
            return;
        }

        if (isTopFrame && frameCounter % 50 === 0) {
            checkPickedElementChange();
        }

        const now = Date.now();
        const video = getActiveVideo(now);

        if (video) {
            const target = document.fullscreenElement || document.body || document.documentElement;
            if (target && !target.contains(wrapper)) target.appendChild(wrapper);
            setPausedVisualState(false);

            const t = video.currentTime + offset;
            const activeSubText = findActiveSubtitle(t);

            // Publie l'état toutes les 180ms en lecture, ou toutes les 1000ms si en pause
            const publishInterval = video.paused && lastPublishedPaused === true ? 1000 : 180;
            if (now - lastPublishedAt >= publishInterval) {
                lastPublishedAt = now;
                lastPublishedPaused = video.paused;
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

            const displayText = now < tempBannerUntil ? tempBannerText : activeSubText;
            if (overlay.innerText !== displayText) {
                overlay.innerText = displayText;
                overlay.style.backgroundColor =
                    prefs.bgBox && displayText ? 'rgba(0, 0, 0, 0.78)' : 'transparent';
            }

            if (prefs.showHudTimer) {
                const currentSec = Math.floor(video.currentTime);
                if (currentSec !== lastHudSecond) {
                    lastHudSecond = currentSec;
                    const sign = offset >= 0 ? '+' : '';
                    hudBadge.textContent = `RavenSub • ${formatHudTime(video.currentTime)} (${sign}${offset.toFixed(1)}s)`;
                }
                if (hudBadge.style.display !== 'block') hudBadge.style.display = 'block';
            } else if (hudBadge.style.display !== 'none') {
                hudBadge.style.display = 'none';
            }
        }

        requestAnimationFrame(renderLoop);
    }

    syncState(false);
    if (isTopFrame) setTimeout(checkPickedElementChange, 600);
    requestAnimationFrame(renderLoop);
})();