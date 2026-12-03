# Scalability and E2E Report

Run date: 2026-12-03T05:19:58.518Z

## Disposable database
- Database: `fitness_scale_bench` (created for this run and dropped in finally).
- Seed target: 15 gyms, 7,500 members, 10,000 memberships, 15,000 payments, 30,000 attendance, 3,000 expenses, 1,500 leads.

- Seeded counts: `{"gyms":15,"members":7500,"memberships":10000,"payments":15000,"attendance":30000,"expenses":3000,"leads":1500}`.
## Seven real-scale EXPLAIN plans

- PASS Dashboard KPIs & Money-Lost: 1.24 ms; index scan=true; large-table sequential scans=none
- PASS 3-Day Absence Radar: 3.02 ms; index scan=true; large-table sequential scans=none
- PASS Unpaid / Partially-Paid Paginated: 8.59 ms; index scan=true; large-table sequential scans=none
- PASS Attendance Traffic Chart: 1.96 ms; index scan=true; large-table sequential scans=none
- PASS Instagram ROI Aggregation: 0.49 ms; index scan=true; large-table sequential scans=none
- PASS Monthly P&L Trend + Expense Breakdown: 2.79 ms; index scan=true; large-table sequential scans=none
- PASS Members + Audit Log Paginated Viewer: 0.56 ms; index scan=true; large-table sequential scans=none

## Standalone server concurrency

- Requests: 300, 30 concurrent users; 5xx: 0 (0.00%).
- Overall latency: p50 423.2 ms, p95 619.5 ms, p99 701.8 ms.
- Per-route p50/p95/p99: /api/health p50=67.7ms/p95=219.1ms/p99=230.3ms; /join/scale-bench-gym-1 p50=367.0ms/p95=573.6ms/p99=575.5ms; /reports/profit-loss p50=409.8ms/p95=583.4ms/p99=585.0ms; /retention p50=418.0ms/p95=583.0ms/p99=585.8ms; / p50=514.3ms/p95=697.8ms/p99=698.5ms; /members?page=1 p50=522.9ms/p95=702.9ms/p99=811.6ms.
- Peak server RSS: 260.6 MiB; heap: 149.5 MiB.
- Peak active PostgreSQL connections: 5 (pool limit 20).


## Cleanup

- Database `fitness_scale_bench` dropped: verified.
- Configured `.env` target: `fitness_db`.
- Total elapsed: 32379.2 ms.

