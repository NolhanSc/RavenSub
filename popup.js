const addBtn = document.getElementById('addBtn');
const fileInput = document.getElementById('fileInput');
const epSelect = document.getElementById('epSelect');
const status = document.getElementById('status');

function sendToPage(msg) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0];
        if (!tab || !tab.id || !tab.url || !tab.url.startsWith('http')) return;
        chrome.tabs.sendMessage(tab.id, msg, () => {
            void chrome.runtime.lastError;
        });
    });
}

function loadList() {
    chrome.storage.local.get(['ravenSubLibrary', 'ravenSubActive'], (res) => {
        const lib = res.ravenSubLibrary || {};
        const active = res.ravenSubActive || '';
        const names = Object.keys(lib).sort();
        epSelect.innerHTML = '';

        if (!names.length) {
            epSelect.style.display = 'none';
            status.textContent = 'Aucun sous-titre chargé';
            return;
        }

        epSelect.style.display = 'block';
        const def = document.createElement('option');
        def.value = '';
        def.textContent = '-- Choisir un épisode --';
        epSelect.appendChild(def);

        names.forEach((n) => {
            const opt = document.createElement('option');
            opt.value = n;
            opt.textContent = n.replace(/\.srt$/i, '');
            epSelect.appendChild(opt);
        });

        if (active && lib[active]) {
            epSelect.value = active;
            status.textContent = `Actif : ${active.replace(/\.srt$/i, '')}`;
        } else {
            status.textContent = `${names.length} fichier(s) en mémoire`;
        }
    });
}

function changeFontSize(delta) {
    chrome.storage.local.get(['ravenSubFontSize'], (res) => {
        const current = res.ravenSubFontSize || 28;
        const next = Math.max(16, Math.min(64, current + delta));
        chrome.storage.local.set({ ravenSubFontSize: next }, () => {
            sendToPage({ type: 'FONT_SIZE', size: next });
            status.textContent = `Taille du texte : ${next}px`;
        });
    });
}

addBtn.onclick = () => fileInput.click();

fileInput.onchange = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    chrome.storage.local.get(['ravenSubLibrary'], async (res) => {
        const lib = res.ravenSubLibrary || {};
        for (const f of files) lib[f.name] = await f.text();
        const updates = { ravenSubLibrary: lib };
        if (files.length === 1) updates.ravenSubActive = files[0].name;

        chrome.storage.local.set(updates, () => {
            loadList();
            if (files.length === 1) {
                sendToPage({ type: 'LOAD_SUB', name: files[0].name });
            }
        });
    });
};

epSelect.onchange = () => {
    const chosen = epSelect.value;
    chrome.storage.local.set({ ravenSubActive: chosen }, () => {
        if (chosen) {
            sendToPage({ type: 'LOAD_SUB', name: chosen });
            status.textContent = `Actif : ${chosen.replace(/\.srt$/i, '')}`;
        } else {
            sendToPage({ type: 'CLEAR_SUB' });
            status.textContent = 'Sous-titres désactivés';
        }
    });
};

document.getElementById('minusBtn').onclick = () => sendToPage({ type: 'OFFSET', delta: -0.5 });
document.getElementById('plusBtn').onclick = () => sendToPage({ type: 'OFFSET', delta: 0.5 });
document.getElementById('smallerBtn').onclick = () => changeFontSize(-4);
document.getElementById('largerBtn').onclick = () => changeFontSize(4);

loadList();