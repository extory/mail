const path = require("path");
const appDir = path.resolve(__dirname);

module.exports = {
  apps: [
    {
      name: "mail",
      script: "node_modules/.bin/next",
      args: "start -H 127.0.0.1 -p 3100",
      cwd: appDir,
      env: {
        NODE_ENV: "production",
        PORT: 3100,
        // Origin checks must use the public HTTPS URL, not the loopback listener.
        BASE_URL: "https://mail.extory.co",
      },
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      watch: false,
      max_memory_restart: "500M",
      log_date_format: "YYYY-MM-DD HH:mm:ss",
      error_file: path.join(appDir, "logs", "error.log"),
      out_file: path.join(appDir, "logs", "out.log"),
      merge_logs: true,
    },
  ],
};
