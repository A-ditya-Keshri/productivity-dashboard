# 🏭 AI-Powered Worker Productivity Dashboard

A full-stack web application that ingests AI-generated CCTV events from a manufacturing factory, stores them in SQLite, computes real-time productivity metrics, and displays them in a modern dashboard.

![Node.js](https://img.shields.io/badge/Node.js-18-green) ![Express](https://img.shields.io/badge/Express-4.x-blue) ![SQLite](https://img.shields.io/badge/SQLite-3-lightblue) ![Docker](https://img.shields.io/badge/Docker-Ready-blue)

---

## 📐 Architecture Overview

```
┌─────────────────┐     ┌──────────────────────┐     ┌──────────────────┐
│   AI-Powered    │     │     Express.js        │     │     Frontend     │
│  CCTV Cameras   │────▶│     Backend           │────▶│    Dashboard     │
│  (Edge Devices) │     │                       │     │                  │
│                 │ JSON│  ┌─────────────────┐  │ API │  ┌────────────┐ │
│  Computer Vision│ ──▶ │  │  Event Ingest   │  │ ──▶ │  │ Factory    │ │
│  generates      │     │  │  + Dedup        │  │     │  │ Overview   │ │
│  structured     │     │  └────────┬────────┘  │     │  ├────────────┤ │
│  events         │     │           ▼           │     │  │ Worker     │ │
│                 │     │  ┌─────────────────┐  │     │  │ Metrics    │ │
│                 │     │  │   SQLite DB     │  │     │  ├────────────┤ │
│                 │     │  │  (better-sqlite) │  │     │  │ Station   │ │
│                 │     │  └────────┬────────┘  │     │  │ Metrics    │ │
│                 │     │           ▼           │     │  └────────────┘ │
│                 │     │  ┌─────────────────┐  │     │                  │
│                 │     │  │ Metric Engine   │  │     │  Vanilla HTML/   │
│                 │     │  │ (compute on GET)│  │     │  CSS/JS          │
│                 │     │  └─────────────────┘  │     │                  │
└─────────────────┘     └──────────────────────┘     └──────────────────┘
```

### Data Flow

1. **Edge Cameras** run computer vision models and output structured JSON events
2. **Backend API** receives events via `POST /api/events`, deduplicates using SHA256 hashing, and stores in SQLite
3. **Metric Engine** computes productivity metrics on-the-fly when dashboard requests them
4. **Frontend Dashboard** fetches metrics via REST APIs and renders interactive visualizations

---

## 🗄️ Database Schema

### Workers
| Column | Type | Description |
|--------|------|-------------|
| `worker_id` | TEXT (PK) | Unique worker identifier (e.g., "W1") |
| `name` | TEXT | Worker's full name |

### Workstations
| Column | Type | Description |
|--------|------|-------------|
| `station_id` | TEXT (PK) | Unique station identifier (e.g., "S1") |
| `name` | TEXT | Station name/type (e.g., "Assembly Line A") |

### Events
| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER (PK) | Auto-incrementing ID |
| `event_uid` | TEXT (UNIQUE) | SHA256 hash for deduplication |
| `timestamp` | TEXT | ISO 8601 timestamp |
| `worker_id` | TEXT (FK) | References `workers.worker_id` |
| `workstation_id` | TEXT (FK) | References `workstations.station_id` |
| `event_type` | TEXT | `working` \| `idle` \| `absent` \| `product_count` |
| `confidence` | REAL | Model confidence score (0.0–1.0) |
| `count` | INTEGER | Units produced (for `product_count` events) |
| `created_at` | TEXT | Insertion timestamp |

**Indexes:** `timestamp`, `worker_id`, `workstation_id`, `event_type`

---

## 📊 Metric Definitions

### Worker-Level Metrics
| Metric | Definition |
|--------|------------|
| **Total Active Time** | Sum of durations where `event_type = 'working'` |
| **Total Idle Time** | Sum of durations where `event_type = 'idle'` |
| **Utilization %** | `(active_time / (shift_days × 8 hours)) × 100` |
| **Total Units Produced** | Sum of `count` from `product_count` events |
| **Units per Hour** | `total_units / active_hours` |

### Workstation-Level Metrics
| Metric | Definition |
|--------|------------|
| **Occupancy Time** | Time any worker was present (working + idle) |
| **Utilization %** | `(active_time / (shift_days × 8 hours)) × 100` |
| **Total Units Produced** | Sum of `count` for all `product_count` events at this station |
| **Throughput Rate** | `total_units / occupancy_hours` |

### Factory-Level Metrics
| Metric | Definition |
|--------|------------|
| **Total Productive Time** | Sum of all worker active times |
| **Total Production Count** | Sum of all units produced across all workers |
| **Avg Production Rate** | Mean of worker-level `units_per_hour` |
| **Avg Utilization** | Mean of worker-level `utilization_pct` |

### How Durations Are Computed

**Time-delta approach:** The duration of an event = time until the next event for the same worker/station.

- Events are sorted by timestamp
- Duration = `next_event.timestamp - current_event.timestamp`
- If no next event exists, default duration = **5 minutes**
- Duration is capped at **1 hour** to handle gaps in data
- `product_count` events are **instantaneous** — they don't consume time but their `count` field is summed

### How Production Events Are Aggregated

- `product_count` events carry a `count` field indicating units produced
- These are **additive** — all `count` values are simply summed for total production
- They are **independent** of time-based activity events (working/idle/absent)
- A worker can produce units while at any workstation; the units are attributed to both the worker AND the workstation
- Throughput rate divides total units by active/occupancy hours

---

## ⚠️ Assumptions & Tradeoffs

1. **Shift duration = 8 hours** (08:00–16:00 UTC) for utilization calculations
2. **Events are point-in-time observations** — the system infers duration from inter-event gaps
3. **Last event duration = 5 minutes** — conservative default when no subsequent event exists
4. **Max event duration = 1 hour** — events with gaps > 1 hour are capped to prevent skewing
5. **Metrics computed on-the-fly** — no pre-aggregation; suitable for the demo scale (6 workers, 6 stations)
6. **SQLite for simplicity** — trades horizontal scalability for zero-config operation

---

## 🔌 API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/events` | Ingest one or more events (JSON body) |
| `POST` | `/api/seed` | Re-seed database with fresh dummy data |
| `GET` | `/api/workers` | List all workers |
| `GET` | `/api/workstations` | List all workstations |
| `GET` | `/api/metrics/workers` | All worker metrics |
| `GET` | `/api/metrics/workers/:id` | Single worker metrics |
| `GET` | `/api/metrics/workstations` | All workstation metrics |
| `GET` | `/api/metrics/workstations/:id` | Single workstation metrics |
| `GET` | `/api/metrics/factory` | Factory-level aggregated metrics |

### Example: Ingest an Event

```bash
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -d '{
    "timestamp": "2026-01-15T10:15:00Z",
    "worker_id": "W1",
    "workstation_id": "S3",
    "event_type": "working",
    "confidence": 0.93,
    "count": 1
  }'
```

### Batch Ingestion

```bash
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -d '[
    {"timestamp":"2026-01-15T10:15:00Z","worker_id":"W1","workstation_id":"S1","event_type":"working","confidence":0.95,"count":0},
    {"timestamp":"2026-01-15T10:20:00Z","worker_id":"W1","workstation_id":"S1","event_type":"product_count","confidence":0.88,"count":3}
  ]'
```

---

## 🛡️ Edge Case Handling

### 1. Intermittent Connectivity

- The `POST /api/events` endpoint is **idempotent** — duplicate events are safely rejected
- Supports **batch ingestion** — edge devices can buffer events during offline periods and send them in bulk
- The `event_uid` (SHA256 hash) ensures no double-counting even if the same event is sent multiple times
- Response includes counts of `ingested`, `duplicates`, and `errors` for client-side tracking

### 2. Duplicate Events

- Each event is assigned an `event_uid` = `SHA256(timestamp | worker_id | workstation_id | event_type)`
- The `event_uid` column has a `UNIQUE` constraint in the database
- Duplicate insertions return HTTP `409 Conflict` (single event) or are counted in the `duplicates` field (batch)
- This ensures exact-once processing semantics

### 3. Out-of-Order Timestamps

- Events are stored **as-is** regardless of arrival order
- All metric computations sort events by `timestamp ASC` at query time
- This means events can arrive in any order and metrics will still be computed correctly
- The `created_at` field tracks when the event was actually ingested (separate from the event timestamp)

---

## 🧠 Theoretical Questions

### 1. How would you add model versioning?

**Approach: Event-level model metadata + Model Registry**

- Add `model_id` and `model_version` fields to the event schema
- Each edge camera embeds its current model version in every emitted event
- Maintain a **Model Registry** table:
  ```sql
  CREATE TABLE model_versions (
    model_id TEXT,
    version TEXT,
    deployed_at DATETIME,
    accuracy REAL,
    description TEXT
  );
  ```
- The dashboard can then filter metrics by model version to compare performance
- API endpoints like `GET /api/metrics/workers?model_version=v2.1` enable A/B analysis
- Before deploying a new model, run it in **shadow mode** alongside the production model and compare outputs

### 2. How would you detect model drift?

**Approach: Statistical monitoring + Confidence tracking**

- **Confidence Score Distribution**: Track the distribution of `confidence` values over time. A significant shift (e.g., mean confidence dropping below a threshold) indicates potential drift
- **Output Distribution Monitoring**: Track the ratio of event types (working:idle:absent) over sliding time windows. Use statistical tests (KS test, chi-squared) to detect distribution shifts
- **Ground Truth Validation**: Periodically sample events and have human reviewers verify labels. Compare model predictions against ground truth to compute precision/recall over time
- **Alert System**: Set thresholds (e.g., confidence < 0.7 for > 10% of events) and trigger alerts when breached
- **Feature Drift Detection**: Monitor input features (lighting conditions, camera angles) for distributional changes that may cause model degradation

### 3. How would you trigger retraining?

**Approach: Automated pipeline with human-in-the-loop**

- **Automated Triggers:**
  - Confidence scores drop below threshold for sustained period (e.g., 24 hours)
  - Event type distribution deviates > 2σ from historical baseline
  - Accuracy on validation set drops below acceptable threshold
- **Pipeline:**
  1. Collect recent labeled data (human-verified samples)
  2. Augment with historical training data
  3. Retrain model using the combined dataset
  4. Evaluate on holdout test set
  5. If performance improves → deploy to staging → A/B test → promote to production
  6. If not → alert ML team for manual investigation
- **Infrastructure:** Use a workflow orchestrator (Airflow, Kubeflow) to automate the pipeline
- **Version Control:** Tag every training run with dataset version, hyperparameters, and evaluation metrics

### 4. How does this scale from 5 cameras → 100+ cameras → multi-site?

**5 → 20 cameras (Current architecture works)**
- SQLite handles this volume easily
- Single Express.js server is sufficient
- Add connection pooling if needed

**20 → 100 cameras**
- Replace SQLite with **PostgreSQL** or **TimescaleDB** for better concurrent writes
- Add a **message queue** (Redis Streams, RabbitMQ, or Kafka) between edge devices and the backend to buffer high-volume event ingestion
- Pre-compute and cache metrics instead of computing on-the-fly
- Add **horizontal scaling** with multiple Express instances behind a load balancer (Nginx)
- Use **Redis** for caching frequently accessed metrics

**100+ cameras → Multi-site**
- Deploy **Kafka** for inter-site event streaming
- Each site runs its own local backend for low-latency ingestion
- A **central aggregation service** collects metrics from all sites
- Use **Kubernetes** for container orchestration across sites
- Implement **data partitioning** by site/region
- Add **CDN** for serving the frontend dashboard globally
- Consider **ClickHouse** or **Apache Druid** for analytics at scale
- Implement **multi-tenancy** in the dashboard for site-level views

```
Site A Edge ──┐                    ┌── Site Dashboard A
Site B Edge ──┼── Kafka ── Central ┼── Site Dashboard B
Site C Edge ──┘   Cluster  Agg    └── Global Dashboard
```

---

## 🚀 Quick Start

### Option 1: Run with Node.js
```bash
cd backend
npm install
node server.js
# Opens at http://localhost:3000
```

### Option 2: Run with Docker
```bash
docker-compose up --build
# Opens at http://localhost:3000
```

The database is **automatically seeded** with sample data on first run.

To **re-seed** data at any time:
```bash
curl -X POST http://localhost:3000/api/seed
```
Or click the **🌱 Re-seed Data** button in the dashboard.

---

## 📁 Project Structure

```
ai-productivity-dashboard/
├── backend/
│   ├── server.js        # Express app with all API routes
│   ├── db.js            # SQLite setup and schema
│   ├── seed.js          # Sample data generator
│   └── package.json     # Node.js dependencies
├── frontend/
│   ├── index.html       # Dashboard single-page app
│   ├── css/style.css    # Dark theme design system
│   └── js/app.js        # API integration and rendering
├── Dockerfile           # Container image definition
├── docker-compose.yml   # Container orchestration
├── .gitignore
└── README.md
```

---

## 🛠️ Tech Stack

- **Backend:** Node.js + Express.js
- **Database:** SQLite via better-sqlite3
- **Frontend:** Vanilla HTML, CSS, JavaScript
- **Fonts:** Google Fonts (Inter)
- **Containerization:** Docker + Docker Compose
