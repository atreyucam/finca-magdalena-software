const { spawnSync } = require("child_process");

function runInDocker() {
  const container = process.env.FINCA_API_CONTAINER || "finca_api";
  const result = spawnSync(
    "docker",
    ["exec", container, "sh", "-lc", "cd /usr/src/app && NODE_ENV=development node scripts/migrate-ventas-v3.js --inside-docker"],
    { stdio: "inherit" }
  );

  if (result.error) {
    throw result.error;
  }

  process.exit(result.status ?? 1);
}

async function runLocal() {
  const { connect, sync } = require("../src/db");
  await connect();
  await sync();
  console.log("✅ Migración Ventas V3 aplicada con éxito");
}

(async () => {
  try {
    if (process.platform === "win32" && !process.argv.includes("--inside-docker")) {
      runInDocker();
      return;
    }

    await runLocal();
    process.exit(0);
  } catch (error) {
    console.error("❌ Error en db:migrate:ventas:v3:", error?.message || error);
    process.exit(1);
  }
})();

module.exports = {
  runLocal,
};
