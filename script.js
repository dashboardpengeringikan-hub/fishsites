const themeButton = document.getElementById('theme-button');
const refreshButton = document.getElementById('refresh-button');
const connectionStatus = document.getElementById('connection-status');
const lastSyncTime = document.getElementById('last-sync-time');
const endpointDisplay = document.getElementById('endpoint-display');

// === ISIKAN URL WEB APP GOOGLE APPS SCRIPT ANDA DI SINI ===
// Pastikan berakhiran ?action=read
const DATA_ENDPOINT = 'https://script.google.com/macros/s/AKfycbytDg_BlBeoOKm64ucUc2ZzMQD0_9X4cwThU_l4kpoLTd1dXbQguseRQSe1D5M1Jv-V/exec?action=read';

const POLL_INTERVAL = 3000; // Refresh data otomatis tiap 3 detik
const MAX_HISTORY = 12;

let isFetching = false;
let lastRenderedSignature = '';
const displayedValues = {
    temperature: null,
    humidity: null
};

// Parsing timestamp aman (mendukung ISO string maupun "YYYY-MM-DD HH:mm:ss")
function parseReadingDate(rawTs) {
    if (!rawTs) return new Date();
    if (typeof rawTs === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(rawTs.trim())) {
        return new Date(rawTs.trim().replace(' ', 'T'));
    }
    const parsed = new Date(rawTs);
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

// Animasi perpindahan angka agar terasa halus (smooth)
function animateValue(el, targetVal, decimals = 1, duration = 450) {
    if (!el) return;
    const nextNum = Number(targetVal);
    if (Number.isNaN(nextNum)) {
        el.textContent = '—';
        return;
    }

    const prevNum = displayedValues[el.dataset.metricKey];
    el.dataset.metricKey = el.id;

    if (prevNum === null || Number.isNaN(prevNum) || Math.abs(prevNum - nextNum) < 0.001) {
        el.textContent = nextNum.toLocaleString('id-ID', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
        displayedValues[el.id] = nextNum;
        return;
    }

    const startTime = performance.now();
    function step(now) {
        const progress = Math.min((now - startTime) / duration, 1);
        // Easing cubic out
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
            displayedValues[el.id] = nextNum;
        }
    }
    requestAnimationFrame(step);
}

function updateCards(latest) {
    const tempEl = document.getElementById('inside-temperature-value');
    const humEl = document.getElementById('inside-humidity-value');
    const tempStatusEl = document.getElementById('inside-temperature-status');
    const humStatusEl = document.getElementById('inside-humidity-status');

    const temperature = latest.temperature == null ? 0 : Number(latest.temperature);
    const humidity = latest.humidity == null ? 0 : Number(latest.humidity);

    animateValue(tempEl, temperature, 1, 450);
    animateValue(humEl, humidity, 0, 450);

    if (tempStatusEl) {
        tempStatusEl.textContent =
            temperature < 25 ? 'Terasa lebih sejuk' :
            temperature > 29 ? 'Terasa lebih hangat' :
            'Dalam rentang nyaman';
    }

    if (humStatusEl) {
        humStatusEl.textContent =
            humidity < 50 ? 'Udara relatif kering' :
            humidity > 70 ? 'Udara relatif lembap' :
            'Kelembapan sedang';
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
        const temp = item.temperature == null ? 0 : Number(item.temperature);
        const hum = item.humidity == null ? 0 : Number(item.humidity);
        const readingTime = parseReadingDate(item.timestamp);

        const row = template.content.firstElementChild.cloneNode(true);
        row.style.animationDelay = `${Math.min(idx * 25, 250)}ms`;

        const timeEl = row.querySelector('[data-template-id="recent-time"]');
        if (timeEl) {
            timeEl.dateTime = readingTime.toISOString();
            timeEl.textContent = readingTime.toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
            });
        }

        const dateEl = row.querySelector('[data-template-id="recent-date"]');
        if (dateEl) {
            dateEl.textContent = readingTime.toLocaleDateString('id-ID', {
                day: 'numeric',
                month: 'long',
                year: 'numeric'
            });
        }

        const tempSpan = row.querySelector('[data-template-id="recent-temperature"]');
        if (tempSpan) {
            tempSpan.textContent = temp.toLocaleString('id-ID', {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1
            }) + ' °C';
        }

        const humSpan = row.querySelector('[data-template-id="recent-humidity"]');
        if (humSpan) {
            humSpan.textContent = hum.toLocaleString('id-ID', {
                maximumFractionDigits: 1
            }) + ' %';
        }

        fragment.appendChild(row);
    });

    // Ganti isi list sekaligus agar tidak berkedip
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

    if (!DATA_ENDPOINT || DATA_ENDPOINT.includes('PASTE_URL')) {
        setSyncStatus('Mode simulasi (URL belum diisi)');
        return;
    }

    isFetching = true;
    try {
        // Tambahkan _t agar tidak terkena cache browser/proxy
        const separator = DATA_ENDPOINT.includes('?') ? '&' : '?';
        const urlWithBust = `${DATA_ENDPOINT}${separator}_t=${Date.now()}`;

        const response = await fetch(urlWithBust, { cache: 'no-store' });
        if (!response.ok) throw new Error('Endpoint tidak dapat diakses');

        const payload = await response.json();

        // Support format baru ({ latest, history }) maupun format lama ({ data: { inside } })
        let latest = payload.latest;
        let history = Array.isArray(payload.history) ? payload.history : null;

        if (!latest && payload.data && payload.data.inside) {
            latest = payload.data.inside;
        }
        if (!history && latest) {
            history = [latest];
        }

        const signature = JSON.stringify({ latest, history });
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

        if (endpointDisplay) endpointDisplay.textContent = 'Terhubung (1 Sensor · Auto 3s)';
        setSyncStatus('Terhubung ke Google Sheets', now);
    } catch (error) {
        console.error(error);
        if (endpointDisplay) endpointDisplay.textContent = 'Gangguan koneksi';
        setSyncStatus('Gagal mengambil data dari Google Sheets');
    } finally {
        isFetching = false;
    }
}

// Fitur Mode Malam/Siang
themeButton.addEventListener('click', () => {
    const night = document.body.classList.toggle('night');
    document.getElementById('night-label').classList.toggle('hidden', night);
    document.getElementById('day-label').classList.toggle('hidden', !night);
    document.getElementById('night-icon').classList.toggle('hidden', night);
    document.getElementById('day-icon').classList.toggle('hidden', !night);
    themeButton.setAttribute('aria-pressed', String(night));
    themeButton.setAttribute('aria-label', night ? 'Aktifkan mode siang' : 'Aktifkan mode malam');
});

// Tombol Refresh Manual
refreshButton.addEventListener('click', () => {
    refreshButton.disabled = true;
    lastRenderedSignature = ''; // Paksa render ulang jika diklik manual
    pollEndpoint().finally(() => {
        window.setTimeout(() => { refreshButton.disabled = false; }, 350);
    });
});

// Inisialisasi
if (window.lucide) {
    lucide.createIcons();
}

window.setTimeout(() => {
    const splash = document.getElementById('splash-screen');
    if (splash) splash.classList.add('is-hidden');
}, 850);

// Ambil data langsung saat dibuka, lalu cek otomatis setiap 3 detik
pollEndpoint();
window.setInterval(pollEndpoint, POLL_INTERVAL);