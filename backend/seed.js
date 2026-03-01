const db = require('./db');

// ─── Sample Workers ──────────────────────────────────────────────
const WORKERS = [
    { worker_id: 'W1', name: 'Alice Johnson' },
    { worker_id: 'W2', name: 'Bob Martinez' },
    { worker_id: 'W3', name: 'Carol Chen' },
    { worker_id: 'W4', name: 'David Kim' },
    { worker_id: 'W5', name: 'Emily Davis' },
    { worker_id: 'W6', name: 'Frank Wilson' },
];

// ─── Sample Workstations ─────────────────────────────────────────
const WORKSTATIONS = [
    { station_id: 'S1', name: 'Assembly Line A' },
    { station_id: 'S2', name: 'Assembly Line B' },
    { station_id: 'S3', name: 'Quality Control' },
    { station_id: 'S4', name: 'Packaging Unit' },
    { station_id: 'S5', name: 'Welding Bay' },
    { station_id: 'S6', name: 'CNC Machining' },
];

// ─── Worker-Workstation Assignments ──────────────────────────────
// Each worker is primarily assigned to one workstation
const ASSIGNMENTS = {
    W1: 'S1', W2: 'S2', W3: 'S3',
    W4: 'S4', W5: 'S5', W6: 'S6',
};

// ─── Helper Functions ────────────────────────────────────────────
const crypto = require('crypto');

function generateEventUid(timestamp, workerId, stationId, eventType) {
    const payload = `${timestamp}|${workerId}|${stationId}|${eventType}`;
    return crypto.createHash('sha256').update(payload).digest('hex');
}

function randomFloat(min, max) {
    return Math.round((Math.random() * (max - min) + min) * 100) / 100;
}

function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ─── Generate Events for a Full Shift ────────────────────────────
function generateEventsForWorker(workerId, stationId, shiftDate) {
    const events = [];
    // Shift: 08:00 to 16:00 (8 hours)
    const shiftStart = new Date(`${shiftDate}T08:00:00Z`);
    const shiftEnd = new Date(`${shiftDate}T16:00:00Z`);

    let currentTime = new Date(shiftStart);

    while (currentTime < shiftEnd) {
        // Determine event type with weighted probabilities
        const roll = Math.random();
        let eventType, duration;

        if (roll < 0.60) {
            // 60% chance of working (15-45 min blocks)
            eventType = 'working';
            duration = randomInt(15, 45);
        } else if (roll < 0.80) {
            // 20% chance of idle (5-20 min)
            eventType = 'idle';
            duration = randomInt(5, 20);
        } else if (roll < 0.90) {
            // 10% chance of absent (10-30 min, e.g. break)
            eventType = 'absent';
            duration = randomInt(10, 30);
        } else {
            // 10% chance of product_count event
            eventType = 'product_count';
            duration = 5; // short event
        }

        const timestamp = currentTime.toISOString();
        const confidence = randomFloat(0.80, 0.99);
        const count = eventType === 'product_count' ? randomInt(1, 8) : 0;

        events.push({
            event_uid: generateEventUid(timestamp, workerId, stationId, eventType),
            timestamp,
            worker_id: workerId,
            workstation_id: stationId,
            event_type: eventType,
            confidence,
            count,
        });

        // Advance time
        currentTime = new Date(currentTime.getTime() + duration * 60 * 1000);
    }

    return events;
}

// ─── Seed Function ───────────────────────────────────────────────
function seed() {
    // Clear existing data
    db.exec('DELETE FROM events');
    db.exec('DELETE FROM workstations');
    db.exec('DELETE FROM workers');

    // Insert workers
    const insertWorker = db.prepare('INSERT INTO workers (worker_id, name) VALUES (?, ?)');
    for (const w of WORKERS) {
        insertWorker.run(w.worker_id, w.name);
    }

    // Insert workstations
    const insertStation = db.prepare('INSERT INTO workstations (station_id, name) VALUES (?, ?)');
    for (const s of WORKSTATIONS) {
        insertStation.run(s.station_id, s.name);
    }

    // Generate events for 3 days to have rich data
    const insertEvent = db.prepare(`
    INSERT INTO events (event_uid, timestamp, worker_id, workstation_id, event_type, confidence, count)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

    const dates = ['2026-01-13', '2026-01-14', '2026-01-15'];
    let totalEvents = 0;

    const insertMany = db.transaction(() => {
        for (const date of dates) {
            for (const worker of WORKERS) {
                const stationId = ASSIGNMENTS[worker.worker_id];
                const events = generateEventsForWorker(worker.worker_id, stationId, date);
                for (const evt of events) {
                    insertEvent.run(
                        evt.event_uid, evt.timestamp, evt.worker_id,
                        evt.workstation_id, evt.event_type, evt.confidence, evt.count
                    );
                    totalEvents++;
                }
            }
        }
    });

    insertMany();

    console.log(`✅ Seeded ${WORKERS.length} workers, ${WORKSTATIONS.length} workstations, ${totalEvents} events`);
    return { workers: WORKERS.length, workstations: WORKSTATIONS.length, events: totalEvents };
}

// Run if called directly
if (require.main === module) {
    seed();
    process.exit(0);
}

module.exports = { seed, WORKERS, WORKSTATIONS };
