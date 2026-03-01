const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');
const { seed } = require('./seed');

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Serve frontend static files
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ─── Constants ───────────────────────────────────────────────────
const SHIFT_DURATION_HOURS = 8;
const SHIFT_DURATION_MS = SHIFT_DURATION_HOURS * 60 * 60 * 1000;
const DEFAULT_LAST_EVENT_DURATION_MS = 5 * 60 * 1000; // 5 minutes

// ─── Helper: Generate event UID for dedup ────────────────────────
function generateEventUid(timestamp, workerId, stationId, eventType) {
    const payload = `${timestamp}|${workerId}|${stationId}|${eventType}`;
    return crypto.createHash('sha256').update(payload).digest('hex');
}

// ═══════════════════════════════════════════════════════════════════
//  API ROUTES
// ═══════════════════════════════════════════════════════════════════

// ─── POST /api/events — Ingest AI events ─────────────────────────
app.post('/api/events', (req, res) => {
    try {
        // Support single event or array of events
        const events = Array.isArray(req.body) ? req.body : [req.body];
        const results = { ingested: 0, duplicates: 0, errors: [] };

        const insertStmt = db.prepare(`
      INSERT INTO events (event_uid, timestamp, worker_id, workstation_id, event_type, confidence, count)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

        const insertMany = db.transaction((evts) => {
            for (const evt of evts) {
                // Validate required fields
                if (!evt.timestamp || !evt.worker_id || !evt.workstation_id || !evt.event_type) {
                    results.errors.push({ event: evt, error: 'Missing required fields' });
                    continue;
                }

                // Validate event_type
                const validTypes = ['working', 'idle', 'absent', 'product_count'];
                if (!validTypes.includes(evt.event_type)) {
                    results.errors.push({ event: evt, error: `Invalid event_type: ${evt.event_type}` });
                    continue;
                }

                const eventUid = generateEventUid(
                    evt.timestamp, evt.worker_id, evt.workstation_id, evt.event_type
                );

                try {
                    insertStmt.run(
                        eventUid,
                        evt.timestamp,
                        evt.worker_id,
                        evt.workstation_id,
                        evt.event_type,
                        evt.confidence || 0,
                        evt.count || 0
                    );
                    results.ingested++;
                } catch (err) {
                    if (err.message.includes('UNIQUE constraint')) {
                        results.duplicates++;
                    } else {
                        results.errors.push({ event: evt, error: err.message });
                    }
                }
            }
        });

        insertMany(events);

        // If all were duplicates and only one event sent, return 409
        if (events.length === 1 && results.duplicates === 1) {
            return res.status(409).json({ message: 'Duplicate event', ...results });
        }

        res.status(201).json(results);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── POST /api/seed — Re-seed dummy data ─────────────────────────
app.post('/api/seed', (req, res) => {
    try {
        const result = seed();
        res.json({ message: 'Database re-seeded successfully', ...result });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /api/workers — List all workers ─────────────────────────
app.get('/api/workers', (req, res) => {
    const workers = db.prepare('SELECT * FROM workers ORDER BY worker_id').all();
    res.json(workers);
});

// ─── GET /api/workstations — List all workstations ───────────────
app.get('/api/workstations', (req, res) => {
    const stations = db.prepare('SELECT * FROM workstations ORDER BY station_id').all();
    res.json(stations);
});

// ═══════════════════════════════════════════════════════════════════
//  METRIC COMPUTATION
// ═══════════════════════════════════════════════════════════════════

/**
 * Compute time durations from a list of events sorted by timestamp.
 * 
 * ASSUMPTION: The duration of an activity = time until the next event 
 * for the same worker. If it's the last event, duration = DEFAULT_LAST_EVENT_DURATION_MS.
 * 
 * ASSUMPTION: product_count events represent instantaneous observations;
 * they do NOT consume time. The count field is summed for total units.
 * 
 * ASSUMPTION: Shift duration = 8 hours for utilization calculations.
 */
function computeTimeDurations(events) {
    let workingMs = 0;
    let idleMs = 0;
    let absentMs = 0;
    let totalUnits = 0;

    for (let i = 0; i < events.length; i++) {
        const evt = events[i];

        if (evt.event_type === 'product_count') {
            totalUnits += evt.count || 0;
            continue;
        }

        // Calculate duration until next non-product_count event
        let durationMs = DEFAULT_LAST_EVENT_DURATION_MS;
        for (let j = i + 1; j < events.length; j++) {
            if (events[j].event_type !== 'product_count') {
                durationMs = new Date(events[j].timestamp) - new Date(evt.timestamp);
                break;
            }
        }

        // Cap duration at 1 hour max to handle gaps in data
        durationMs = Math.min(durationMs, 60 * 60 * 1000);

        switch (evt.event_type) {
            case 'working':
                workingMs += durationMs;
                break;
            case 'idle':
                idleMs += durationMs;
                break;
            case 'absent':
                absentMs += durationMs;
                break;
        }
    }

    return { workingMs, idleMs, absentMs, totalUnits };
}

function msToHours(ms) {
    return Math.round((ms / (1000 * 60 * 60)) * 100) / 100;
}

function msToMinutes(ms) {
    return Math.round(ms / (1000 * 60));
}

// ─── GET /api/metrics/workers — All worker metrics ───────────────
app.get('/api/metrics/workers', (req, res) => {
    try {
        const workers = db.prepare('SELECT * FROM workers ORDER BY worker_id').all();
        const metrics = workers.map(worker => computeWorkerMetrics(worker.worker_id, worker.name));
        res.json(metrics);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /api/metrics/workers/:id — Single worker metrics ────────
app.get('/api/metrics/workers/:id', (req, res) => {
    try {
        const worker = db.prepare('SELECT * FROM workers WHERE worker_id = ?').get(req.params.id);
        if (!worker) return res.status(404).json({ error: 'Worker not found' });
        const metrics = computeWorkerMetrics(worker.worker_id, worker.name);
        res.json(metrics);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function computeWorkerMetrics(workerId, workerName) {
    const events = db.prepare(
        'SELECT * FROM events WHERE worker_id = ? ORDER BY timestamp ASC'
    ).all(workerId);

    const { workingMs, idleMs, absentMs, totalUnits } = computeTimeDurations(events);

    // Count unique shift days for this worker
    const shiftDays = db.prepare(
        `SELECT COUNT(DISTINCT date(timestamp)) as days FROM events WHERE worker_id = ?`
    ).get(workerId).days || 1;

    const totalShiftMs = shiftDays * SHIFT_DURATION_MS;
    const activeHours = msToHours(workingMs);
    const utilizationPct = totalShiftMs > 0
        ? Math.round((workingMs / totalShiftMs) * 10000) / 100
        : 0;
    const unitsPerHour = activeHours > 0
        ? Math.round((totalUnits / activeHours) * 100) / 100
        : 0;

    return {
        worker_id: workerId,
        name: workerName,
        total_active_time_min: msToMinutes(workingMs),
        total_idle_time_min: msToMinutes(idleMs),
        total_absent_time_min: msToMinutes(absentMs),
        utilization_pct: utilizationPct,
        total_units_produced: totalUnits,
        units_per_hour: unitsPerHour,
        shift_days: shiftDays,
    };
}

// ─── GET /api/metrics/workstations — All workstation metrics ─────
app.get('/api/metrics/workstations', (req, res) => {
    try {
        const stations = db.prepare('SELECT * FROM workstations ORDER BY station_id').all();
        const metrics = stations.map(s => computeStationMetrics(s.station_id, s.name));
        res.json(metrics);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── GET /api/metrics/workstations/:id — Single workstation ──────
app.get('/api/metrics/workstations/:id', (req, res) => {
    try {
        const station = db.prepare('SELECT * FROM workstations WHERE station_id = ?').get(req.params.id);
        if (!station) return res.status(404).json({ error: 'Workstation not found' });
        const metrics = computeStationMetrics(station.station_id, station.name);
        res.json(metrics);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

function computeStationMetrics(stationId, stationName) {
    const events = db.prepare(
        'SELECT * FROM events WHERE workstation_id = ? ORDER BY timestamp ASC'
    ).all(stationId);

    const { workingMs, idleMs, absentMs, totalUnits } = computeTimeDurations(events);

    const occupancyMs = workingMs + idleMs; // time someone was at the station (not absent)

    const shiftDays = db.prepare(
        `SELECT COUNT(DISTINCT date(timestamp)) as days FROM events WHERE workstation_id = ?`
    ).get(stationId).days || 1;

    const totalShiftMs = shiftDays * SHIFT_DURATION_MS;
    const occupancyHours = msToHours(occupancyMs);
    const utilizationPct = totalShiftMs > 0
        ? Math.round((workingMs / totalShiftMs) * 10000) / 100
        : 0;
    const throughputRate = occupancyHours > 0
        ? Math.round((totalUnits / occupancyHours) * 100) / 100
        : 0;

    return {
        station_id: stationId,
        name: stationName,
        occupancy_time_min: msToMinutes(occupancyMs),
        active_time_min: msToMinutes(workingMs),
        utilization_pct: utilizationPct,
        total_units_produced: totalUnits,
        throughput_rate: throughputRate,
        shift_days: shiftDays,
    };
}

// ─── GET /api/metrics/factory — Factory-level metrics ────────────
app.get('/api/metrics/factory', (req, res) => {
    try {
        // Get all workers and workstations metrics
        const workers = db.prepare('SELECT * FROM workers ORDER BY worker_id').all();
        const workerMetrics = workers.map(w => computeWorkerMetrics(w.worker_id, w.name));

        const stations = db.prepare('SELECT * FROM workstations ORDER BY station_id').all();
        const stationMetrics = stations.map(s => computeStationMetrics(s.station_id, s.name));

        // Aggregate
        const totalProductiveTimeMin = workerMetrics.reduce((sum, w) => sum + w.total_active_time_min, 0);
        const totalIdleTimeMin = workerMetrics.reduce((sum, w) => sum + w.total_idle_time_min, 0);
        const totalProductionCount = workerMetrics.reduce((sum, w) => sum + w.total_units_produced, 0);
        const avgUtilization = workerMetrics.length > 0
            ? Math.round(workerMetrics.reduce((sum, w) => sum + w.utilization_pct, 0) / workerMetrics.length * 100) / 100
            : 0;
        const avgProductionRateWorkers = workerMetrics.length > 0
            ? Math.round(workerMetrics.reduce((sum, w) => sum + w.units_per_hour, 0) / workerMetrics.length * 100) / 100
            : 0;
        const avgProductionRateStations = stationMetrics.length > 0
            ? Math.round(stationMetrics.reduce((sum, s) => sum + s.throughput_rate, 0) / stationMetrics.length * 100) / 100
            : 0;

        const totalEvents = db.prepare('SELECT COUNT(*) as cnt FROM events').get().cnt;

        res.json({
            total_workers: workers.length,
            total_workstations: stations.length,
            total_events: totalEvents,
            total_productive_time_min: totalProductiveTimeMin,
            total_productive_time_hours: msToHours(totalProductiveTimeMin * 60 * 1000),
            total_idle_time_min: totalIdleTimeMin,
            total_production_count: totalProductionCount,
            avg_utilization_pct: avgUtilization,
            avg_production_rate_per_worker: avgProductionRateWorkers,
            avg_production_rate_per_station: avgProductionRateStations,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── Catch-all: serve frontend ───────────────────────────────────
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html'));
});

// ─── Start Server ────────────────────────────────────────────────
app.listen(PORT, () => {
    // Auto-seed if database is empty
    const count = db.prepare('SELECT COUNT(*) as cnt FROM workers').get().cnt;
    if (count === 0) {
        console.log('📦 Database empty — seeding with sample data...');
        seed();
    }
    console.log(`\n🚀 AI Productivity Dashboard running at http://localhost:${PORT}\n`);
});

module.exports = app;
