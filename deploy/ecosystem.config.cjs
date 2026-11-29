// PM2 Process Manager Configuration for Next.js Standalone
// Usage: pm2 start deploy/ecosystem.config.cjs --env production
module.exports = {
  apps: [
    {
      name: "gym-crm-web",
      script: ".next/standalone/server.js",
      cwd: "/srv/gym-crm",
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: "900M",
      env_production: {
        NODE_ENV: "production",
        PORT: 3060,
        HOSTNAME: "127.0.0.1",
      },
      // Log management & rotation friendliness
      error_file: "/var/log/gym-crm/web-error.log",
      out_file: "/var/log/gym-crm/web-out.log",
      merge_logs: true,
      log_date_format: "YYYY-MM-DD HH:mm:ss Z",
    },
  ],
};
