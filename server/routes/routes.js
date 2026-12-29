const { Router } = require("express");

const helpers = require("./../handlers/helpers.handler");
const locals = require("./../handlers/locals.handler");
const renders = require("./renders.routes");
const domains = require("./domain.routes");
const health = require("./health.routes");
const link = require("./link.routes");
const user = require("./user.routes");
const auth = require("./auth.routes");
const coreport = require("./coreport.routes");
const cloudflare = require("./cloudflare.routes");
const discovery = require("./discovery.routes");
const payment = require("./payment.routes");
const refund = require("./refund.routes");

const renderRouter = Router();
renderRouter.use(renders);

const apiRouter = Router();
apiRouter.use(locals.noLayout);
apiRouter.use("/domains", domains);
apiRouter.use("/health", health);
apiRouter.use("/links", link);
apiRouter.use("/users", user);
apiRouter.use("/auth", auth);
apiRouter.use("/coreport", coreport);
apiRouter.use("/payments", payment);
apiRouter.use("/refunds", refund);
apiRouter.use("/cloudflare", cloudflare);
apiRouter.use("/", discovery);

module.exports = {
  api: apiRouter,
  render: renderRouter,
};
