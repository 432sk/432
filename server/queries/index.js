const admin = require("./admin.queries");
const apiKey = require("./apiKey.queries");
const checkout = require("./checkout.queries");
const domain = require("./domain.queries");
const visit = require("./visit.queries");
const link = require("./link.queries");
const user = require("./user.queries");
const host = require("./host.queries");
const payment = require("./payment.queries");
const refund = require("./refund.queries");

module.exports = {
	admin,
  apiKey,
	checkout,
  domain,
  host,
  link,
  payment,
  refund,
  user,
  visit
};
