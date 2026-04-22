const { spawnSync } = require("child_process");

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

function runInDocker() {
  const container = process.env.FINCA_API_CONTAINER || "finca_api";
  run("docker", [
    "exec",
    container,
    "sh",
    "-lc",
    "cd /usr/src/app && RUN_PG_INTEGRATION=1 NODE_ENV=test npx jest --runInBand --runTestsByPath src/test/integration/inventario.v2.pg.test.js src/test/integration/inventario.v2.schema.pg.test.js src/test/integration/tareas.reservas.pg.test.js",
  ]);
}

function runLocal() {
  run("npx", [
    "cross-env",
    "NODE_ENV=test",
    "RUN_PG_INTEGRATION=1",
    "jest",
    "--runInBand",
    "--runTestsByPath",
    "src/test/integration/inventario.v2.pg.test.js",
    "src/test/integration/inventario.v2.schema.pg.test.js",
    "src/test/integration/tareas.reservas.pg.test.js",
  ]);
}

try {
  if (process.platform === "win32" && !process.argv.includes("--inside-docker")) {
    runInDocker();
  } else {
    runLocal();
  }
} catch (error) {
  console.error("❌ Error en test:integration:inventario:v2:", error);
  process.exit(1);
}
