const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('fileInput');
const epList = document.getElementById('epList');
const libActions = document.getElementById('libActions');
const libCount = document.getElementById('libCount');
const status = document.getElementById('status');

const connDot = document.getElementById('connDot');
const connText = document.getElementById('connText');
const syncBadge = document.getElementById('syncBadge');
const timerCurrent = document.getElementById('timerCurrent');
const timerTotal = document.getElementById('timerTotal');
const waveProgress = document.getElementById('waveProgress');
const waveBars = document.getElementById('waveBars');
const livePreview = document.getElementById('livePreview');

const offsetVal = document.getElementById('offsetVal');
const offsetSub = document.getElementById('offsetSub');
const sizeRange = document.getElementById('sizeRange');
const sizeVal = document.getElementById('sizeVal');
const posRange = document.getElementById('posRange');
const posVal = document.getElementById('posVal');
const whiteBtn = document.getElementById('whiteBtn');
const yellowBtn = document.getElementById('yellowBtn');
const bgCheck = document.getElementById('bgCheck');
const autoNextCheck = document.getElementById('autoNextCheck');
const hudTimerCheck = document.getElementById('hudTimerCheck');

const DEFAULT_PREFS = {
    fontSize: 28,
    bottomPct: 10,
    color: '#ffffff',
    bgBox: false,
    autoNext: true,
    showHudTimer: false
};

(function buildWaveBars() {
    const heights = [30, 55, 80, 45, 95, 60, 40, 85, 100, 50, 35, 75, 90, 45, 65, 85, 40, 70, 95, 55, 35, 80, 60, 45, 90, 70, 40, 65, 85, 50, 35, 75, 60, 45, 80, 40];
    heights.forEach((h) => {
        const bar = document.createElement('span');
        bar.style.height = `${h}%`;
        waveBars.appendChild(bar);
    });
})();

function formatHMS(sec, withMs = false) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const base = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    if (!withMs) return base;
    const cs = Math.floor((sec % 1) * 100);
    return `${base}.${String(cs).padStart(2, '0')}`;
}

async function sendToActiveTab(msg) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id || !tab.url || !tab.url.startsWith('http')) return;

    chrome.tabs.sendMessage(tab.id, msg, async () => {
        if (chrome.runtime.lastError) {
            try {
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id, allFrames: true },
                    files: ['content.js']
                });
                setTimeout(() => {
                    chrome.tabs.sendMessage(tab.id, msg, () => void chrome.runtime.lastError);
                }, 120);
            } catch (e) { }
        }
    });
}

// Lit directement l'état en direct publié par l'iframe vidéo dans chrome.storage.local
function pollVideoTimer() {
    chrome.storage.local.get(['ravenSubLiveStatus'], (res) => {
        if (chrome.runtime.lastError) return;
        const info = res.ravenSubLiveStatus;
        const isFresh = info && info.hasVideo && Date.now() - (info.updatedAt || 0) < 2500;

        if (!isFresh) {
            connDot.classList.remove('active');
            connText.textContent = 'Aucune vidéo en lecture';
            return;
        }

        connDot.classList.add('active');
        connText.textContent = info.paused ? 'LECTEUR EN PAUSE' : 'SYNC EN COURS • Lecteur actif';
        timerCurrent.textContent = formatHMS(info.currentTime, true);
        timerTotal.textContent = `/ ${formatHMS(info.duration, false)}`;

        const pct = info.duration > 0 ? Math.min(100, Math.max(0, (info.currentTime / info.duration) * 100)) : 0;
        waveProgress.style.width = `${pct.toFixed(1)}%`;

        if (info.currentSub) {
            livePreview.textContent = `« ${info.currentSub.replace(/\n/g, ' ')} »`;
            livePreview.style.color = '#ffffff';
        } else {
            livePreview.textContent = info.subCount > 0 ? '« ...silence / dialogue en attente... »' : '« Aucun fichier sous-titre actif »';
            livePreview.style.color = '#6e889e';
        }

        const activeTimeTag = document.getElementById('activeEpTime');
        if (activeTimeTag) activeTimeTag.textContent = `▶ ${formatHMS(info.currentTime, false)}`;
    });
}

async function readFileSmartEncoding(file) {
    const buffer = await file.arrayBuffer();
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch (e) {
        return new TextDecoder('windows-1252').decode(buffer);
    }
}

async function importFiles(fileList) {
    const validExts = ['.srt', '.vtt', '.ass', '.ssa'];
    const files = Array.from(fileList).filter((f) =>
        validExts.some((ext) => f.name.toLowerCase().endsWith(ext))
    );
    if (!files.length) {
        status.textContent = 'Format invalide (.srt, .vtt, .ass uniquement)';
        return;
    }

    chrome.storage.local.get(['ravenSubLibrary'], async (res) => {
        const lib = res.ravenSubLibrary || {};
        for (const f of files) {
            lib[f.name] = await readFileSmartEncoding(f);
        }
        const updates = { ravenSubLibrary: lib };
        if (files.length === 1) updates.ravenSubActive = files[0].name;

        chrome.storage.local.set(updates, () => {
            refreshUI();
            sendToActiveTab({ type: 'SYNC_STATE' });
            status.textContent = `${files.length} fichier(s) importé(s)`;
        });
    });
}

function updatePrefs(updater, label) {
    chrome.storage.local.get(['ravenSubPrefs'], (res) => {
        const prefs = { ...DEFAULT_PREFS, ...(res.ravenSubPrefs || {}) };
        updater(prefs);
        chrome.storage.local.set({ ravenSubPrefs: prefs }, () => {
            refreshUI();
            sendToActiveTab({ type: 'SYNC_STATE' });
            if (label) status.textContent = label;
        });
    });
}

function updateOffset(delta, reset = false) {
    chrome.storage.local.get(['ravenSubActive', 'ravenSubOffsets'], (res) => {
        const active = res.ravenSubActive;
        if (!active) {
            status.textContent = 'Sélectionne d’abord un épisode';
            return;
        }
        const offsets = res.ravenSubOffsets || {};
        const next = reset ? 0 : Math.round(((offsets[active] || 0) + delta) * 10) / 10;
        offsets[active] = next;
        chrome.storage.local.set({ ravenSubOffsets: offsets }, () => {
            refreshUI();
            sendToActiveTab({ type: 'SYNC_STATE' });
            status.textContent = `Décalage mémorisé : ${next >= 0 ? '+' : ''}${next.toFixed(1)}s`;
        });
    });
}

function refreshUI() {
    chrome.storage.local.get(
        ['ravenSubLibrary', 'ravenSubActive', 'ravenSubOffsets', 'ravenSubPrefs'],
        (res) => {
            const lib = res.ravenSubLibrary || {};
            const active = res.ravenSubActive || '';
            const offsets = res.ravenSubOffsets || {};
            const prefs = { ...DEFAULT_PREFS, ...(res.ravenSubPrefs || {}) };
            const names = Object.keys(lib).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            const activeIdx = names.indexOf(active);

            libCount.textContent = `${names.length} fichier${names.length > 1 ? 's' : ''}`;
            epList.innerHTML = '';

            if (!names.length) {
                libActions.style.display = 'none';
                offsetVal.textContent = '+0.0s';
                offsetSub.textContent = 'Aucun épisode';
                syncBadge.textContent = 'En attente de fichier';
            } else {
                libActions.style.display = 'flex';
                const off = active ? offsets[active] || 0 : 0;
                offsetVal.textContent = `${off >= 0 ? '+' : ''}${off.toFixed(1)}s`;
                offsetSub.textContent = active ? '✓ Mémorisé pour cet épisode' : 'Choisis un épisode';
                syncBadge.textContent = `Synchronisé • Écart ${off >= 0 ? '+' : ''}${off.toFixed(1)}s`;

                names.forEach((name, idx) => {
                    const item = document.createElement('div');
                    item.className = `ep-item${name === active ? ' active' : ''}`;

                    const titleEl = document.createElement('span');
                    titleEl.className = 'ep-name';
                    titleEl.textContent = name.replace(/\.(srt|vtt|ass|ssa)$/i, '');
                    titleEl.title = name;

                    const tag = document.createElement('span');
                    if (name === active) {
                        tag.className = 'ep-tag tag-live';
                        tag.id = 'activeEpTime';
                        tag.textContent = '▶ EN COURS';
                    } else if (activeIdx !== -1 && idx < activeIdx) {
                        tag.className = 'ep-tag tag-done';
                        tag.textContent = '✓ Visionné';
                    } else {
                        tag.className = 'ep-tag tag-wait';
                        tag.textContent = 'En attente';
                    }

                    const delBtn = document.createElement('button');
                    delBtn.className = 'ep-del';
                    delBtn.textContent = '✕';
                    delBtn.title = 'Supprimer cet épisode';
                    delBtn.onclick = (e) => {
                        e.stopPropagation();
                        delete lib[name];
                        delete offsets[name];
                        const nextActive = active === name ? '' : active;
                        chrome.storage.local.set({ ravenSubLibrary: lib, ravenSubOffsets: offsets, ravenSubActive: nextActive }, () => {
                            refreshUI();
                            sendToActiveTab({ type: 'SYNC_STATE' });
                            status.textContent = 'Épisode supprimé';
                        });
                    };

                    item.onclick = () => {
                        chrome.storage.local.set({ ravenSubActive: name }, () => {
                            refreshUI();
                            sendToActiveTab({ type: 'SYNC_STATE' });
                            status.textContent = `Actif : ${name.replace(/\.(srt|vtt|ass|ssa)$/i, '')}`;
                        });
                    };

                    item.appendChild(titleEl);
                    item.appendChild(tag);
                    item.appendChild(delBtn);
                    epList.appendChild(item);
                });
            }

            sizeRange.value = prefs.fontSize;
            sizeVal.textContent = `${prefs.fontSize}px`;
            posRange.value = prefs.bottomPct;
            posVal.textContent = `${prefs.bottomPct}%`;

            whiteBtn.classList.toggle('selected', prefs.color !== '#ffe600');
            yellowBtn.classList.toggle('selected', prefs.color === '#ffe600');
            bgCheck.checked = Boolean(prefs.bgBox);
            autoNextCheck.checked = prefs.autoNext !== false;
            hudTimerCheck.checked = Boolean(prefs.showHudTimer);
        }
    );
}

dropZone.onclick = () => fileInput.click();
fileInput.onchange = (e) => importFiles(e.target.files);
dropZone.ondragover = (e) => { e.preventDefault(); dropZone.classList.add('dragover'); };
dropZone.ondragleave = () => dropZone.classList.remove('dragover');
dropZone.ondrop = (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files.length) importFiles(e.dataTransfer.files);
};

document.getElementById('nextEpBtnTop').onclick = () => {
    chrome.storage.local.get(['ravenSubLibrary', 'ravenSubActive'], (res) => {
        const lib = res.ravenSubLibrary || {};
        const names = Object.keys(lib).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const idx = names.indexOf(res.ravenSubActive || '');
        if (idx !== -1 && idx + 1 < names.length) {
            const nextEp = names[idx + 1];
            chrome.storage.local.set({ ravenSubActive: nextEp }, () => {
                refreshUI();
                sendToActiveTab({ type: 'SYNC_STATE' });
                status.textContent = `Passage à : ${nextEp.replace(/\.(srt|vtt|ass|ssa)$/i, '')}`;
            });
        } else {
            status.textContent = 'Dernier épisode atteint';
        }
    });
};

document.getElementById('delAllBtn').onclick = () => {
    chrome.storage.local.set({ ravenSubLibrary: {}, ravenSubOffsets: {}, ravenSubActive: '' }, () => {
        refreshUI();
        sendToActiveTab({ type: 'SYNC_STATE' });
        status.textContent = 'Bibliothèque vidée';
    });
};

document.getElementById('minusBtn').onclick = () => updateOffset(-0.5);
document.getElementById('plusBtn').onclick = () => updateOffset(0.5);
document.getElementById('resetOffsetBtn').onclick = () => updateOffset(0, true);

sizeRange.oninput = () => {
    sizeVal.textContent = `${sizeRange.value}px`;
    updatePrefs((p) => (p.fontSize = Number(sizeRange.value)));
};
posRange.oninput = () => {
    posVal.textContent = `${posRange.value}%`;
    updatePrefs((p) => (p.bottomPct = Number(posRange.value)));
};

whiteBtn.onclick = () => updatePrefs((p) => (p.color = '#ffffff'), 'Couleur : Blanc');
yellowBtn.onclick = () => updatePrefs((p) => (p.color = '#ffe600'), 'Couleur : Jaune');
bgCheck.onchange = () => updatePrefs((p) => (p.bgBox = bgCheck.checked));
autoNextCheck.onchange = () => updatePrefs((p) => (p.autoNext = autoNextCheck.checked));
hudTimerCheck.onchange = () => updatePrefs((p) => (p.showHudTimer = hudTimerCheck.checked));

sendToActiveTab({ type: 'SYNC_STATE' });
refreshUI();
pollVideoTimer();
setInterval(pollVideoTimer, 150);