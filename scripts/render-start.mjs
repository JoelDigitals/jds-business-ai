import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);

for (let index = 0; index < args.length; index += 1) {
  const current = args[index];
  const next = args[index + 1];

  if (current === "--port" && next) {
    process.env.PORT = next;
    index += 1;
  }

  if (current === "--host" && next) {
    process.env.HOST = next;
    process.env.NITRO_HOST = next;
    index += 1;
  }
}

process.env.HOST ||= "0.0.0.0";
process.env.NITRO_HOST ||= process.env.HOST;

let stopping = false;
let localAI;
let restartTimer;

function startLocalAI() {
  if (process.env.LOCAL_AI_DISABLED === "1") return;
  const script = fileURLToPath(new URL("./local-ai-server.mjs", import.meta.url));
  localAI = spawn(process.execPath, [script], {
    env: process.env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  localAI.on("exit", (code, signal) => {
    if (stopping) return;
    console.error(`[local-ai] Process stopped (${code ?? signal}); restarting in 5 seconds.`);
    restartTimer = setTimeout(startLocalAI, 5000);
  });
}

function shutdown(signal) {
  stopping = true;
  clearTimeout(restartTimer);
  if (localAI && !localAI.killed) localAI.kill(signal);
  setTimeout(() => process.exit(0), 5000).unref();
}

startLocalAI();
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

await import("../.output/server/index.mjs");
