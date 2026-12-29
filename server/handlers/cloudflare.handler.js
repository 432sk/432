const {
  buildAuthorizeUrl,
  createCloudflareClient,
  createState,
  ensureDnsRecord,
  exchangeCodeForToken,
  verifyState,
} = require("../cloudflare-oauth");
const env = require("../env");
const query = require("../queries");
const { CustomError, hasProFeature } = require("../utils");

function getStateSecret() {
  return env.BETTER_AUTH_SECRET || env.CLOUDFLARE_CLIENT_SECRET;
}

function getAppOrigin(req) {
  if (env.APP_ORIGIN) return env.APP_ORIGIN.replace(/\/$/, "");
  return `${req.protocol}://${req.get("host")}`;
}

function ensureConfigured() {
  if (!env.CLOUDFLARE_CLIENT_ID || !env.CLOUDFLARE_CLIENT_SECRET || !env.CLOUDFLARE_REDIRECT_URI) {
    throw new CustomError("Cloudflare OAuth is not configured.", 500);
  }
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderPopup(res, { appOrigin, status, message }) {
  const safeStatus = status === "success" ? "success" : "error";
  const safeMessage = escapeHtml(message);
  const payload = JSON.stringify({
    source: "432-cloudflare",
    status: safeStatus,
    message,
  });

  res.type("html").send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Cloudflare DNS</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f1f4f6; color: #264656; margin: 0; min-height: 100vh; display: grid; place-items: center; }
    main { width: min(420px, calc(100vw - 32px)); background: #fff; border-radius: 12px; padding: 28px; box-shadow: 0 16px 40px rgba(38, 70, 86, 0.12); text-align: center; }
    h1 { font-size: 24px; margin: 0 0 12px; }
    p { margin: 0 0 18px; line-height: 1.45; color: #607685; }
    .success { color: #4fb976; }
    .error { color: #ef363b; }
    button { border: 0; border-radius: 999px; padding: 10px 18px; background: #2d8cff; color: #fff; font: inherit; cursor: pointer; }
  </style>
</head>
<body>
  <main>
    <h1 class="${safeStatus}">${safeStatus === "success" ? "DNS record added" : "Cloudflare error"}</h1>
    <p>${safeMessage}</p>
    <button type="button" onclick="window.close()">Close</button>
  </main>
  <script>
    if (window.opener) {
      window.opener.postMessage(${payload}, ${JSON.stringify(appOrigin)});
      window.setTimeout(function() { window.close(); }, 900);
    }
  </script>
</body>
</html>`);
}

async function authorize(req, res) {
  ensureConfigured();

  if (!hasProFeature(req.user, "custom_domains")) {
    throw new CustomError("Custom domains are available with Pro.", 403);
  }

  const domain = await query.domain.find({
    uuid: req.params.id,
    user_id: req.user.id,
  });

  if (!domain) {
    throw new CustomError("Domain was not found.", 404);
  }

  const state = createState({
    domain_uuid: domain.uuid,
    user_id: req.user.id,
  }, getStateSecret());

  res.redirect(buildAuthorizeUrl({
    clientId: env.CLOUDFLARE_CLIENT_ID,
    redirectUri: env.CLOUDFLARE_REDIRECT_URI,
    state,
  }));
}

async function callback(req, res) {
  const appOrigin = getAppOrigin(req);

  try {
    ensureConfigured();

    if (req.query.error) {
      throw new Error(req.query.error_description || req.query.error);
    }

    if (!req.query.code) {
      throw new Error("Cloudflare did not return an authorization code.");
    }

    const state = verifyState(req.query.state, getStateSecret());
    const domain = await query.domain.find({
      uuid: state.domain_uuid,
      user_id: state.user_id,
    });

    if (!domain) {
      throw new Error("Domain was not found for this account.");
    }

    const accessToken = await exchangeCodeForToken({
      code: req.query.code,
      clientId: env.CLOUDFLARE_CLIENT_ID,
      clientSecret: env.CLOUDFLARE_CLIENT_SECRET,
      redirectUri: env.CLOUDFLARE_REDIRECT_URI,
    });
    const client = createCloudflareClient(accessToken);
    const result = await ensureDnsRecord(client, domain, env);
    const action = result.existing ? "already exists" : "was created";

    renderPopup(res, {
      appOrigin,
      status: "success",
      message: `Cloudflare DNS record for ${domain.address} ${action}.`,
    });
  } catch (error) {
    renderPopup(res, {
      appOrigin,
      status: "error",
      message: error.message || "Could not add the Cloudflare DNS record.",
    });
  }
}

module.exports = {
  authorize,
  callback,
};
