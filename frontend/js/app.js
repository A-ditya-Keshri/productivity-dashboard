/* ═══════════════════════════════════════════════════════════════════
   AI Productivity Dashboard — Frontend Application
   ═══════════════════════════════════════════════════════════════════ */

const API_BASE = '';

// ─── State ───────────────────────────────────────────────────────
let factoryData = null;
let workerData = [];
let stationData = [];

// ─── DOM Ready ───────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    initTabs();
    initButtons();
    loadAllData();
});

// ═══════════════════════════════════════════════════════════════════
//  TAB NAVIGATION
// ═══════════════════════════════════════════════════════════════════
function initTabs() {
    const tabs = document.querySelectorAll('.tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            // Update tab active state
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            // Show corresponding panel
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            const panelId = `panel-${tab.dataset.tab}`;
            document.getElementById(panelId).classList.add('active');
        });
    });
}

// ═══════════════════════════════════════════════════════════════════
//  BUTTON HANDLERS
// ═══════════════════════════════════════════════════════════════════
function initButtons() {
    document.getElementById('btn-refresh').addEventListener('click', () => {
        showToast('Refreshing metrics...', 'info');
        loadAllData();
    });

    document.getElementById('btn-seed').addEventListener('click', async () => {
        try {
            showToast('Re-seeding database...', 'info');
            const res = await fetch(`${API_BASE}/api/seed`, { method: 'POST' });
            const data = await res.json();
            showToast(`✅ Seeded ${data.events} events, ${data.workers} workers`, 'success');
            loadAllData();
        } catch (err) {
            showToast('❌ Failed to re-seed', 'error');
        }
    });
}

// ═══════════════════════════════════════════════════════════════════
//  DATA LOADING
// ═══════════════════════════════════════════════════════════════════
async function loadAllData() {
    try {
        showSkeletons();
        const [factory, workers, stations] = await Promise.all([
            fetchJSON('/api/metrics/factory'),
            fetchJSON('/api/metrics/workers'),
            fetchJSON('/api/metrics/workstations'),
        ]);

        factoryData = factory;
        workerData = workers;
        stationData = stations;

        renderFactory(factory);
        renderWorkers(workers);
        renderWorkstations(stations);
        populateFilters(workers, stations);
        renderBarCharts(workers, stations);

        document.getElementById('status-dot').classList.remove('error');
    } catch (err) {
        console.error('Failed to load data:', err);
        document.getElementById('status-dot').classList.add('error');
        showToast('❌ Failed to connect to API', 'error');
    }
}

async function fetchJSON(endpoint) {
    const res = await fetch(`${API_BASE}${endpoint}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}

// ═══════════════════════════════════════════════════════════════════
//  SKELETONS (Loading State)
// ═══════════════════════════════════════════════════════════════════
function showSkeletons() {
    const factoryEl = document.getElementById('factory-summary');
    factoryEl.innerHTML = Array(6).fill('<div class="skeleton skeleton-card"></div>').join('');

    const workerEl = document.getElementById('worker-cards');
    workerEl.innerHTML = Array(6).fill('<div class="skeleton skeleton-metric-card"></div>').join('');

    const stationEl = document.getElementById('station-cards');
    stationEl.innerHTML = Array(6).fill('<div class="skeleton skeleton-metric-card"></div>').join('');
}

// ═══════════════════════════════════════════════════════════════════
//  RENDER: Factory Overview
// ═══════════════════════════════════════════════════════════════════
function renderFactory(data) {
    const el = document.getElementById('factory-summary');
    el.innerHTML = `
    ${summaryCard('👷', 'Total Workers', data.total_workers, '', 'blue')}
    ${summaryCard('⚙️', 'Workstations', data.total_workstations, '', 'purple')}
    ${summaryCard('📡', 'Total Events', data.total_events.toLocaleString(), '', 'cyan')}
    ${summaryCard('⏱️', 'Productive Time', `${data.total_productive_time_hours}h`, `${data.total_productive_time_min} minutes`, 'green')}
    ${summaryCard('📦', 'Total Production', data.total_production_count.toLocaleString(), `Avg ${data.avg_production_rate_per_worker} units/hr/worker`, 'amber')}
    ${summaryCard('📈', 'Avg Utilization', `${data.avg_utilization_pct}%`, `Across all workers`, 'red')}
  `;
}

function summaryCard(icon, label, value, sub, color) {
    return `
    <div class="summary-card ${color}">
      <div class="card-icon">${icon}</div>
      <div class="card-label">${label}</div>
      <div class="card-value">${value}</div>
      ${sub ? `<div class="card-sub">${sub}</div>` : ''}
    </div>
  `;
}

// ═══════════════════════════════════════════════════════════════════
//  RENDER: Worker Cards
// ═══════════════════════════════════════════════════════════════════
function renderWorkers(workers, filterValue = 'all') {
    const el = document.getElementById('worker-cards');
    const filtered = filterValue === 'all' ? workers : workers.filter(w => w.worker_id === filterValue);

    const avatarColors = ['var(--gradient-blue)', 'var(--gradient-green)', 'var(--gradient-amber)',
        'var(--gradient-purple)', 'var(--gradient-cyan)', 'var(--gradient-red)'];

    el.innerHTML = filtered.map((w, i) => {
        const utilClass = w.utilization_pct >= 70 ? 'high' : w.utilization_pct >= 40 ? 'medium' : 'low';
        const totalMin = w.total_active_time_min + w.total_idle_time_min + w.total_absent_time_min;
        const activePct = totalMin > 0 ? Math.round((w.total_active_time_min / totalMin) * 100) : 0;

        return `
      <div class="metric-card" id="worker-card-${w.worker_id}">
        <div class="card-header">
          <div class="card-header-left">
            <div class="avatar" style="background: ${avatarColors[i % 6]}">
              ${w.name.charAt(0)}
            </div>
            <div>
              <div class="card-title">${w.name}</div>
              <div class="card-id">${w.worker_id} · ${w.shift_days} shift(s)</div>
            </div>
          </div>
          <div class="utilization-badge ${utilClass}">${w.utilization_pct}%</div>
        </div>
        <div class="metric-rows">
          <div class="metric-row">
            <span class="metric-label"><span class="dot green"></span> Active Time</span>
            <span class="metric-value">${formatMinutes(w.total_active_time_min)}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot amber"></span> Idle Time</span>
            <span class="metric-value">${formatMinutes(w.total_idle_time_min)}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot red"></span> Absent Time</span>
            <span class="metric-value">${formatMinutes(w.total_absent_time_min)}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot blue"></span> Units Produced</span>
            <span class="metric-value">${w.total_units_produced}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot purple"></span> Units / Hour</span>
            <span class="metric-value">${w.units_per_hour}</span>
          </div>
        </div>
        <div class="progress-container">
          <div class="progress-label-row">
            <span>Activity Distribution</span>
            <span>${activePct}% active</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill green" style="width: ${activePct}%"></div>
          </div>
        </div>
      </div>
    `;
    }).join('');
}

// ═══════════════════════════════════════════════════════════════════
//  RENDER: Workstation Cards
// ═══════════════════════════════════════════════════════════════════
function renderWorkstations(stations, filterValue = 'all') {
    const el = document.getElementById('station-cards');
    const filtered = filterValue === 'all' ? stations : stations.filter(s => s.station_id === filterValue);

    const stationIcons = ['🔧', '🔩', '🔍', '📦', '⚡', '🛠️'];

    el.innerHTML = filtered.map((s, i) => {
        const utilClass = s.utilization_pct >= 70 ? 'high' : s.utilization_pct >= 40 ? 'medium' : 'low';

        return `
      <div class="metric-card" id="station-card-${s.station_id}">
        <div class="card-header">
          <div class="card-header-left">
            <div class="avatar" style="background: var(--gradient-cyan)">
              ${stationIcons[i % 6]}
            </div>
            <div>
              <div class="card-title">${s.name}</div>
              <div class="card-id">${s.station_id} · ${s.shift_days} shift(s)</div>
            </div>
          </div>
          <div class="utilization-badge ${utilClass}">${s.utilization_pct}%</div>
        </div>
        <div class="metric-rows">
          <div class="metric-row">
            <span class="metric-label"><span class="dot cyan"></span> Occupancy Time</span>
            <span class="metric-value">${formatMinutes(s.occupancy_time_min)}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot green"></span> Active Time</span>
            <span class="metric-value">${formatMinutes(s.active_time_min)}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot blue"></span> Units Produced</span>
            <span class="metric-value">${s.total_units_produced}</span>
          </div>
          <div class="metric-row">
            <span class="metric-label"><span class="dot purple"></span> Throughput Rate</span>
            <span class="metric-value">${s.throughput_rate} u/hr</span>
          </div>
        </div>
        <div class="progress-container">
          <div class="progress-label-row">
            <span>Utilization</span>
            <span>${s.utilization_pct}%</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill blue" style="width: ${Math.min(s.utilization_pct, 100)}%"></div>
          </div>
        </div>
      </div>
    `;
    }).join('');
}

// ═══════════════════════════════════════════════════════════════════
//  RENDER: Bar Charts
// ═══════════════════════════════════════════════════════════════════
function renderBarCharts(workers, stations) {
    // Worker Utilization Bar Chart
    const workerChart = document.getElementById('worker-bar-chart');
    workerChart.innerHTML = workers.map((w, i) => `
    <div class="bar-item">
      <div class="bar-label">${w.name.split(' ')[0]}</div>
      <div class="bar-track">
        <div class="bar-fill gradient-${i + 1}" style="width: ${Math.min(w.utilization_pct, 100)}%">
          ${w.utilization_pct}%
        </div>
      </div>
    </div>
  `).join('');

    // Station Throughput Bar Chart
    const stationChart = document.getElementById('station-bar-chart');
    const maxThroughput = Math.max(...stations.map(s => s.throughput_rate), 1);
    stationChart.innerHTML = stations.map((s, i) => {
        const pct = Math.round((s.throughput_rate / maxThroughput) * 100);
        return `
      <div class="bar-item">
        <div class="bar-label">${s.name.split(' ').slice(0, 2).join(' ')}</div>
        <div class="bar-track">
          <div class="bar-fill gradient-${i + 1}" style="width: ${pct}%">
            ${s.throughput_rate} u/hr
          </div>
        </div>
      </div>
    `;
    }).join('');
}

// ═══════════════════════════════════════════════════════════════════
//  FILTERS
// ═══════════════════════════════════════════════════════════════════
function populateFilters(workers, stations) {
    const workerFilter = document.getElementById('worker-filter');
    workerFilter.innerHTML = '<option value="all">All Workers</option>' +
        workers.map(w => `<option value="${w.worker_id}">${w.name} (${w.worker_id})</option>`).join('');

    workerFilter.addEventListener('change', (e) => {
        renderWorkers(workerData, e.target.value);
    });

    const stationFilter = document.getElementById('station-filter');
    stationFilter.innerHTML = '<option value="all">All Workstations</option>' +
        stations.map(s => `<option value="${s.station_id}">${s.name} (${s.station_id})</option>`).join('');

    stationFilter.addEventListener('change', (e) => {
        renderWorkstations(stationData, e.target.value);
    });
}

// ═══════════════════════════════════════════════════════════════════
//  UTILITIES
// ═══════════════════════════════════════════════════════════════════
function formatMinutes(totalMin) {
    if (totalMin < 60) return `${totalMin}m`;
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return `${hours}h ${mins}m`;
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}
