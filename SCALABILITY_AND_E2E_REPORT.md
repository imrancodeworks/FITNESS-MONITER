# Scalability and E2E Report

Run date: 2026-12-03T05:29:01.902Z

## Disposable database
- Database: `fitness_scale_bench` (created for this run and dropped in finally).
- Seed target: 15 gyms, 7,500 members, 10,000 memberships, 15,000 payments, 30,000 attendance, 3,000 expenses, 1,500 leads.

- Seeded counts: `{"gyms":15,"members":7500,"memberships":10000,"payments":15000,"attendance":30000,"expenses":3000,"leads":1500}`.
## Seven real-scale EXPLAIN plans

- PASS Dashboard KPIs & Money-Lost: 1.18 ms; index scan=true; large-table sequential scans=none
- PASS 3-Day Absence Radar: 3.03 ms; index scan=true; large-table sequential scans=none
- PASS Unpaid / Partially-Paid Paginated: 8.67 ms; index scan=true; large-table sequential scans=none
- PASS Attendance Traffic Chart: 1.96 ms; index scan=true; large-table sequential scans=none
- PASS Instagram ROI Aggregation: 0.39 ms; index scan=true; large-table sequential scans=none
- PASS Monthly P&L Trend + Expense Breakdown: 2.51 ms; index scan=true; large-table sequential scans=none
- PASS Members + Audit Log Paginated Viewer: 0.46 ms; index scan=true; large-table sequential scans=none

## Standalone server concurrency

- Requests: 300, 30 concurrent users, 2 web worker(s); 5xx: 0 (0.00%).
- Overall latency: p50 244.6 ms, p95 373.1 ms, p99 456.7 ms.
- Per-route p50/p95/p99: /api/health p50=38.1ms/p95=87.3ms/p99=185.7ms; /join/scale-bench-gym-1 p50=216.8ms/p95=341.6ms/p99=439.9ms; /reports/profit-loss p50=229.5ms/p95=354.4ms/p99=456.7ms; /retention p50=248.8ms/p95=342.6ms/p99=443.9ms; / p50=305.5ms/p95=385.3ms/p99=510.1ms; /members?page=1 p50=318.9ms/p95=442.3ms/p99=508.9ms.
- Peak server RSS: 199.6 MiB; heap: 98.6 MiB.
- Peak active PostgreSQL connections: 3 (pool limit 20).


## Cleanup

- Database `fitness_scale_bench` dropped: verified.
- Configured `.env` target: `fitness_db`.
- Total elapsed: 33566.7 ms.

