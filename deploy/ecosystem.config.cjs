// PM2 configuration for the Next.js standalone server, in cluster mode.
//   pm2 start deploy/ecosystem.config.cjs --env production && pm2 save
//   pm2 reload gym-crm-web        # zero-downtime restart after a new build
//
// Workers: WEB_CONCURRENCY, else one per CPU (max 4). All workers share PORT; Nginx needs
// no change. The PostgreSQL pool is split between workers (connection_limit is per process),
// so N workers together use the same budget one process did - see deploy/worker-env.cjs.
const { readEnvFile, workerCount, perWorkerDatabaseUrl, perWorkerCompanyConnections } = require("./worker-env.cjs");

// Same env file systemd uses; values already exported in the shell take precedence.
const fileEnv = readEnvFile(process.env.GYM_CRM_ENV_FILE || "/etc/gym-crm/env");
const source = { ...fileEnv, ...process.env };
const instances = workerCount(source);
const pooled = { TENANT_CONNECTIONS_PER_WORKER: perWorkerCompanyConnections(instances, source) };
if (source.DATABASE_URL) pooled.DATABASE_URL = perWorkerDatabaseUrl(source.DATABASE_URL, instances, source);
if (source.DIRECT_URL) pooled.DIRECT_URL = perWorkerDatabaseUrl(source.DIRECT_URL, instances, source);

module.exports = {
  apps: [
    {
      name: "gym-crm-web",
      script: ".next/standalone/server.js",
      cwd: "/srv/gym-crm",
      exec_mode: "cluster",
      instances,
      autorestart: true,
      watch: false,
      // Per worker. Keep workers x this below the VPS memory, leaving room for PostgreSQL.
      max_memory_restart: "900M",
      // pm2 reload: wait for each new worker to listen before stopping the old one.
      wait_ready: false,
      listen_timeout: 15000,
      kill_timeout: 10000,
      exp_backoff_restart_delay: 200,
      env_production: {
        ...fileEnv,
        ...pooled,
        NODE_ENV: "production",
        TZ: "Asia/Kolkata",
        PORT: 3060,
        HOSTNAME: "127.0.0.1",
      },
      error_file: "/var/log/gym-crm/web-error.log",
      out_file: "/var/log/gym-crm/web-out.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
    },
  ],
};
