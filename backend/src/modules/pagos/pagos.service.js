const nominaService = require("../nomina/nomina.service");

module.exports = {
  ...nominaService,
  __deprecated__: true,
  __deprecated_message__: "modules/pagos delega a modules/nomina. Tesoreria sigue siendo la unica dueña del dinero real.",
};
