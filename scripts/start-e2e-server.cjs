const { loadEnvConfig } = require("@next/env");

loadEnvConfig(process.cwd());
process.env.NODE_ENV = "production";
process.env.PORT = process.env.PORT || "8890";
process.env.HOSTNAME = process.env.HOSTNAME || "127.0.0.1";

require("../.next/standalone/server.js");
