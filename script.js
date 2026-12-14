const themeButton = document.getElementById('theme-button');
const connectionStatus = document.getElementById('connection-status');
const lastSyncTime = document.getElementById('last-sync-time');
const endpointDisplay = document.getElementById('endpoint-display');
const fanButtons = document.querySelectorAll('.fan-btn');
const fanModeBadge = document.getElementById('fan-mode-badge');
const fanModeInfo = document.getElementById('fan-mode-info');

// URL Web App Google Apps Script
const BASE_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbytDg_BlBeoOKm64ucUc2ZzMQD0_9X4cwThU_l4kpoLTd1dXbQguseRQSe1D5M1Jv-V/exec';
const DATA_ENDPOINT = `${BASE_SCRIPT_URL}?action=read`;

const POLL_INTERVAL = 3000; // Refresh data otomatis tiap 3 detik
const MAX_HISTORY = 12;

let isFetching = false;
let isUpdatingFan = false;
let lastRenderedSignature = '';
let currentFanMode = 'AUTO';

const displayedValues = {};

function parseReadingDate(rawTs) {
    if (!rawTs) return new Date();
    if (typeof rawTs === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(rawTs.trim())) {
        return new Date(rawTs.trim().replace(' ', 'T'));
    }
    const parsed = new Date(rawTs);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function animateValue(el, targetVal, decimals = 1, duration = 450) {
    if (!el) return;
    const nextNum = Number(targetVal);
    if (Number.isNaN(nextNum)) {
        el.textContent = '—';
        return;
    }

    const key = el.id;
    const prevNum = displayedValues[key];

    if (prevNum === null || prevNum === undefined || Number.isNaN(prevNum) || Math.abs(prevNum - nextNum) < 0.001) {
        el.textContent = nextNum.toLocaleString('id-ID', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
        displayedValues[key] = nextNum;
        return;
    }

    const startTime = performance.now();
    function step(now) {
        const progress = Math.min((now - startTime) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const current = prevNum + (nextNum - prevNum) * eased;

        el.textContent = current.toLocaleString('id-ID', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });

        if (progress < 1) {
            requestAnimationFrame(step);
        } else {
            el.textContent = nextNum.toLocaleString('id-ID', {
                minimumFractionDigits: decimals,
                maximumFractionDigits: decimals
            });
            displayedValues[key] = nextNum;
        }
    }
    requestAnimationFrame(step);
}

function describeTemp(temp) {
    if (temp < 25) return 'Terasa lebih sejuk';
    if (temp > 35) return 'Suhu tinggi (pengeringan aktif)';
    if (temp > 29) return 'Terasa lebih hangat';
    return 'Dalam rentang normal';
}

function describeHum(hum) {
    if (hum < 50) return 'Udara relatif kering';
    if (hum > 70) return 'Udara relatif lembap';
    return 'Kelembapan sedang';
}

function updateCards(latest) {
    const tempIn = Number(latest.tempIn ?? latest.temperature ?? 0);
    const humIn = Number(latest.humIn ?? latest.humidity ?? 0);
    const tempOut = Number(latest.tempOut ?? 0);
    const humOut = Number(latest.humOut ?? 0);

    animateValue(document.getElementById('inside-temperature-value'), tempIn, 1, 450);
    animateValue(document.getElementById('inside-humidity-value'), humIn, 1, 450);
    animateValue(document.getElementById('outside-temperature-value'), tempOut, 1, 450);
    animateValue(document.getElementById('outside-humidity-value'), humOut, 1, 450);

    const inTempStatus = document.getElementById('inside-temperature-status');
    const inHumStatus = document.getElementById('inside-humidity-status');
    const outTempStatus = document.getElementById('outside-temperature-status');
    const outHumStatus = document.getElementById('outside-humidity-status');

    if (inTempStatus) inTempStatus.textContent = describeTemp(tempIn);
    if (inHumStatus) inHumStatus.textContent = describeHum(humIn);
    if (outTempStatus) outTempStatus.textContent = describeTemp(tempOut);
    if (outHumStatus) outHumStatus.textContent = describeHum(humOut);
}

function updateFanUI(mode) {
    const normalized = ['AUTO', 'ON', 'OFF'].includes(String(mode || '').toUpperCase())
        ? String(mode).toUpperCase()
        : 'AUTO';
    currentFanMode = normalized;

    if (fanModeBadge) {
        fanModeBadge.textContent = `MODE: ${normalized}`;
    }

    if (fanModeInfo) {
        if (normalized === 'ON') {
            fanModeInfo.textContent = 'Kipas dipaksa NYALA (sel G2 = ON).';
        } else if (normalized === 'OFF') {
            fanModeInfo.textContent = 'Kipas dipaksa MATI (sel G2 = OFF).';
        } else {
            fanModeInfo.textContent = 'Mode AUTO mengikuti jadwal WITA 08:00–18:00 (sel G2 = AUTO).';
        }
    }

    fanButtons.forEach((btn) => {
        const isSelected = btn.dataset.fanMode === normalized;
        btn.classList.toggle('is-active', isSelected);
        btn.setAttribute('aria-pressed', String(isSelected));
    });
}

async function setFanMode(mode) {
    if (isUpdatingFan) return;
    isUpdatingFan = true;
    fanButtons.forEach((btn) => { btn.disabled = true; });

    try {
        const url = `${BASE_SCRIPT_URL}?action=set_fan&mode=${encodeURIComponent(mode)}&_t=${Date.now()}`;
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error('Gagal mengubah mode kipas');
        const data = await res.json();
        if (data && data.fanMode) {
            updateFanUI(data.fanMode);
        } else {
            updateFanUI(mode);
        }
    } catch (err) {
        console.error(err);
        if (fanModeInfo) fanModeInfo.textContent = 'Gagal memperbarui mode kipas ke Google Sheets.';
    } finally {
        isUpdatingFan = false;
        fanButtons.forEach((btn) => { btn.disabled = false; });
    }
}

function renderHistory(items = []) {
    const list = document.getElementById('inside-recent-list');
    const emptyEl = document.getElementById('inside-recent-empty');
    const template = document.getElementById('reading-template');
    if (!list || !template) return;

    const sliced = items.slice(0, MAX_HISTORY);

    if (!sliced.length) {
        list.replaceChildren();
        if (emptyEl) emptyEl.hidden = false;
        return;
    }

    if (emptyEl) emptyEl.hidden = true;

    const fragment = document.createDocumentFragment();
    sliced.forEach((item, idx) => {
        const tIn = Number(item.tempIn ?? item.temperature ?? 0);
        const hIn = Number(item.humIn ?? item.humidity ?? 0);
        const tOut = Number(item.tempOut ?? 0);
        const hOut = Number(item.humOut ?? 0);
        const readingTime = parseReadingDate(item.timestamp);

        const row = template.content.firstElementChild.cloneNode(true);
        row.style.animationDelay = `${Math.min(idx * 25, 250)}ms`;

        const timeEl = row.querySelector('.recent-time');
        if (timeEl) {
            timeEl.dateTime = readingTime.toISOString();
            timeEl.textContent = readingTime.toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            });
        }

        const dateEl = row.querySelector('.recent-date');
        if (dateEl) {
            dateEl.textContent = readingTime.toLocaleDateString('id-ID', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
            });
        }

        const inTempEl = row.querySelector('.val-in-temp');
        const inHumEl = row.querySelector('.val-in-hum');
        const outTempEl = row.querySelector('.val-out-temp');
        const outHumEl = row.querySelector('.val-out-hum');

        if (inTempEl) inTempEl.textContent = `${tIn.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`;
        if (inHumEl) inHumEl.textContent = `${hIn.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
        if (outTempEl) outTempEl.textContent = `${tOut.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`;
        if (outHumEl) outHumEl.textContent = `${hOut.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

        fragment.appendChild(row);
    });

    list.replaceChildren(fragment);
}

function setSyncStatus(label, now = new Date()) {
    if (connectionStatus) connectionStatus.textContent = label;
    if (lastSyncTime) {
        lastSyncTime.textContent = now.toLocaleString('id-ID', {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    }
}

async function pollEndpoint() {
    if (isFetching) return;
    isFetching = true;

    try {
        const separator = DATA_ENDPOINT.includes('?') ? '&' : '?';
        const urlWithBust = `${DATA_ENDPOINT}${separator}_t=${Date.now()}`;

        const response = await fetch(urlWithBust, { cache: 'no-store' });
        if (!response.ok) throw new Error('Endpoint tidak dapat diakses');

        const payload = await response.json();

        if (payload.fanMode && payload.fanMode !== currentFanMode && !isUpdatingFan) {
            updateFanUI(payload.fanMode);
        }

        let latest = payload.latest;
        let history = Array.isArray(payload.history) ? payload.history : null;

        if (!history && latest) {
            history = [latest];
        }

        const signature = JSON.stringify({ latest, history, fanMode: payload.fanMode });
        if (latest && signature !== lastRenderedSignature) {
            lastRenderedSignature = signature;
            updateCards(latest);
            renderHistory(history || []);
        }

        const now = new Date();
        const updatedTime = document.getElementById('updated-time');
        if (updatedTime) {
            updatedTime.dateTime = now.toISOString();
            updatedTime.textContent = now.toLocaleString('id-ID', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            });
        }

        if (endpointDisplay) endpointDisplay.textContent = 'Terhubung (2 Sensor SHT31 · Auto 3s)';
        setSyncStatus('Terhubung ke Google Sheets', now);
    } catch (error) {
        console.error(error);
        if (endpointDisplay) endpointDisplay.textContent = 'Gangguan koneksi';
        setSyncStatus('Gagal mengambil data dari Google Sheets');
    } finally {
        isFetching = false;
    }
}

fanButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        setFanMode(btn.dataset.fanMode);
    });
});

themeButton.addEventListener('click', () => {
    const night = document.body.classList.toggle('night');
    document.getElementById('night-label').classList.toggle('hidden', night);
    document.getElementById('day-label').classList.toggle('hidden', !night);
    document.getElementById('night-icon').classList.toggle('hidden', night);
    document.getElementById('day-icon').classList.toggle('hidden', !night);
    themeButton.setAttribute('aria-pressed', String(night));
    themeButton.setAttribute('aria-label', night ? 'Aktifkan mode siang' : 'Aktifkan mode malam');
});

if (window.lucide) {
    lucide.createIcons();
}

updateFanUI('AUTO');

window.setTimeout(() => {
    const splash = document.getElementById('splash-screen');
    if (splash) splash.classList.add('is-hidden');
}, 850);

pollEndpoint();
window.setInterval(pollEndpoint, POLL_INTERVAL);