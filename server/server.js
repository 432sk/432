const env = require("./env");

const cookieParser = require("cookie-parser");
const express = require("express");
const helmet = require("helmet");
const path = require("node:path");
const hbs = require("hbs");

const helpers = require("./handlers/helpers.handler");
const renders = require("./handlers/renders.handler");
const seo = require("./handlers/seo.handler");
const asyncHandler = require("./utils/asyncHandler");
const locals = require("./handlers/locals.handler");
const links = require("./handlers/links.handler");
const routes = require("./routes");
const utils = require("./utils");
const query = require("./queries");
const { ROLES } = require("./consts");
const betterAuth = require("./better-auth");
const corepass = require("./corepass");

// run the cron jobs
// the app might be running in cluster mode (multiple instances) so run the cron job only on one cluster (the first one)
// NODE_APP_INSTANCE variable is added by pm2 automatically, if you're using something else to cluster your app, then make sure to set this variable
if (env.NODE_APP_INSTANCE === 0) {
  require("./cron");
}

// create express app
const app = express();

// this tells the express app that it's running behind a proxy server
// and thus it should get the IP address from the proxy server
if (env.TRUST_PROXY) {
  app.set("trust proxy", true);
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cookieParser());
app.use(locals.isHTML);
app.use(["/api", "/webauthn"], (req, res, next) => {
	seo.noindex(res);
	next();
});

// CorePass calls these exact, signed paths without the Better Auth prefix.
// Forward the untouched request before Express consumes the body.
app.all(["/webauthn/data", "/webauthn/restore", "/webauthn/restore/init", "/webauthn/restore/complete"], (req, res, next) => {
	req.url = "/api/auth" + req.url;
	next();
});

app.get("/api/corepass/status", asyncHandler(async (req, res) => {
	res.set("Cache-Control", "private, no-store");
	const { coreId, ...status } = await corepass.state(await betterAuth.getSession(req));
	res.json(status);
}));

app.all(["/api/better-auth/*splat", "/api/auth/*splat"], asyncHandler(async (req, res, next) => {
  // These application routes share the auth prefix and stay with the API router.
  if (/^\/api\/auth\/(?:login|register|logout|apikey)(?:\/|\?|$)/.test(req.url)) return next();
  // Keep both API prefixes available to passkey clients.
  req.url = req.url.replace(/^\/api\/better-auth\//, "/api/auth/");
  res.set("Cache-Control", "private, no-store");
  const handler = await betterAuth.getHandler();
  return handler(req, res);
}));

app.use(express.json({
  verify(req, res, buf) {
    req.rawBody = Buffer.from(buf);
  }
}));
app.use(express.urlencoded({ extended: true }));

// Set up template variables for all routes
app.use(locals.config);

app.get("/robots.txt", seo.robots);
app.get("/sitemap.xml", asyncHandler(seo.sitemap));
app.get("/favicon.ico", (req, res) => res.sendFile(path.join(__dirname, "../static/images/favicon.ico")));

// serve static
app.use("/images", express.static("custom/images"));
app.use("/css", express.static("custom/css", { extensions: ["css"] }));
app.use(express.static("static"));

// Keep the public script URLs stable and expose only the browser bundles.
const browserLibraries = {
	"chart.min.js": path.join(path.dirname(require.resolve("chart.js")), "chart.umd.min.js"),
	"htmx.min.js": require.resolve("htmx.org/dist/htmx.min.js"),
	"qrcode.min.js": require.resolve("qrcodejs/qrcode.min.js"),
	"simplewebauthn.js": path.join(path.dirname(require.resolve("@simplewebauthn/browser")), "../dist/bundle/index.umd.min.js")
};
for (const [name, file] of Object.entries(browserLibraries)) {
	app.get(`/libs/${name}`, (req, res) => res.sendFile(file));
}

app.get("/webtorrent.min.js", (req, res) => {
	res.sendFile(path.join(__dirname, "../node_modules/webtorrent/dist/webtorrent.min.js"));
});
app.get("/webtorrent-sw.min.js", (req, res) => {
	res.setHeader("Service-Worker-Allowed", "/");
	res.sendFile(path.join(__dirname, "../node_modules/webtorrent/dist/sw.min.js"));
});

// template engine / serve html

app.set("view engine", "hbs");
app.set("views", [
  path.join(__dirname, "../custom/views"),
  path.join(__dirname, "views"),
]);
utils.registerHandlebarsHelpers();

// if is custom domain, redirect to the set homepage
app.use(asyncHandler(links.redirectCustomDomainHomepage));

// Render HTML pages with the portal's public metadata.
app.use(seo.pageMetadata);
app.use("/", routes.render);

// handle api requests
app.use("/api/v2", routes.api);
app.use("/api", routes.api);

// show a QR code page for the short link
app.get("/:id/qr", asyncHandler(links.qr));

// redirect the short link to the target
app.get("/:id", asyncHandler(links.redirect));

// 404 pages that don't exist (must be last)
app.use(renders.notFound);

// handle errors coming from above routes
app.use(helpers.error);

if (require.main === module) {
	app.listen(env.PORT, () => {
		console.log(`> Ready on http://localhost:${env.PORT}`);
	});
}

module.exports = app;
