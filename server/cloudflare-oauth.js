const crypto = require("node:crypto");

const CLOUDFLARE_API_ORIGIN = "https://api.cloudflare.com/client/v4";
const CLOUDFLARE_AUTHORIZE_URL = "https://dash.cloudflare.com/oauth2/auth";
const CLOUDFLARE_TOKEN_URL = "https://dash.cloudflare.com/oauth2/token";
const CLOUDFLARE_SCOPES = ["zone.zone.read", "zone.dns.edit"];
const STATE_TTL_MS = 10 * 60 * 1000;

function base64url(input) {
  return Buffer.from(input).toString("base64url");
}

function sign(payload, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
}

function createState(data, secret, now = Date.now()) {
  if (!secret) throw new Error("Cloudflare OAuth state secret is not configured.");

  const payload = base64url(JSON.stringify({
    ...data,
    nonce: crypto.randomBytes(16).toString("hex"),
    exp: now + STATE_TTL_MS,
  }));
  return `${payload}.${sign(payload, secret)}`;
}

function verifyState(state, secret, now = Date.now()) {
  if (!secret) throw new Error("Cloudflare OAuth state secret is not configured.");
  if (!state || typeof state !== "string") throw new Error("Invalid OAuth state.");

  const [payload, signature] = state.split(".");
  if (!payload || !signature) throw new Error("Invalid OAuth state.");

  const expected = sign(payload, secret);
  const actual = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actual.length !== expectedBuffer.length || !crypto.timingSafeEqual(actual, expectedBuffer)) {
    throw new Error("Invalid OAuth state.");
  }

  const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!data.exp || data.exp < now) throw new Error("OAuth state has expired.");
  return data;
}

function buildAuthorizeUrl({ clientId, redirectUri, state }) {
  const url = new URL(CLOUDFLARE_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", CLOUDFLARE_SCOPES.join(" "));
  url.searchParams.set("state", state);
  return url.toString();
}

function hostnameParts(hostname) {
  return String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .split(".")
    .filter(Boolean);
}

function getZoneCandidates(hostname) {
  const parts = hostnameParts(hostname);
  const candidates = [];
  for (let i = 0; i <= parts.length - 2; i += 1) {
    candidates.push(parts.slice(i).join("."));
  }
  return candidates;
}

function getDnsRecordTarget(domain, env) {
  const hostname = String(domain.address || "").toLowerCase();
  const defaultDomain = String(env.DEFAULT_DOMAIN || "").toLowerCase();
  const serverCname = String(env.SERVER_CNAME_ADDRESS || "").toLowerCase();

  if (serverCname && hostname !== defaultDomain) return serverCname;
  return defaultDomain;
}

async function parseCloudflareResponse(response) {
  const body = await response.json().catch(() => null);
  if (response.ok && body?.success !== false) return body;

  const message = body?.errors?.map(error => error.message).filter(Boolean).join(" ") ||
    body?.message ||
    `Cloudflare API request failed with status ${response.status}.`;
  const error = new Error(message);
  error.statusCode = response.status;
  error.response = body;
  throw error;
}

function createCloudflareClient(accessToken, fetchImpl = fetch) {
  async function request(path, options = {}) {
    const response = await fetchImpl(`${CLOUDFLARE_API_ORIGIN}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    return parseCloudflareResponse(response);
  }

  return { request };
}

async function exchangeCodeForToken({ code, clientId, clientSecret, redirectUri, fetchImpl = fetch }) {
  const response = await fetchImpl(CLOUDFLARE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
    }),
  });

  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.access_token) {
    throw new Error(body?.error_description || body?.error || "Cloudflare token exchange failed.");
  }

  return body.access_token;
}

async function findZone(client, hostname) {
  for (const candidate of getZoneCandidates(hostname)) {
    const result = await client.request(`/zones?name=${encodeURIComponent(candidate)}&status=active&per_page=1`);
    const zone = result?.result?.find(item => item.name === candidate);
    if (zone) return zone;
  }

  throw new Error("Cloudflare zone was not found for this domain.");
}

async function findExactDnsRecord(client, zoneId, record) {
  const params = new URLSearchParams({
    type: record.type,
    name: record.name,
    content: record.content,
    per_page: "1",
  });
  const result = await client.request(`/zones/${zoneId}/dns_records?${params.toString()}`);
  return result?.result?.[0] || null;
}

async function ensureDnsRecord(client, domain, env) {
  const record = {
    type: "CNAME",
    name: String(domain.address || "").toLowerCase(),
    content: getDnsRecordTarget(domain, env),
    ttl: 1,
    proxied: false,
  };

  const zone = await findZone(client, record.name);
  const existing = await findExactDnsRecord(client, zone.id, record);
  if (existing) {
    return { created: false, existing: true, record: existing, zone };
  }

  try {
    const created = await client.request(`/zones/${zone.id}/dns_records`, {
      method: "POST",
      body: JSON.stringify(record),
    });
    return { created: true, existing: false, record: created.result, zone };
  } catch (error) {
    const racedExisting = await findExactDnsRecord(client, zone.id, record).catch(() => null);
    if (racedExisting) {
      return { created: false, existing: true, record: racedExisting, zone };
    }
    throw error;
  }
}

module.exports = {
  CLOUDFLARE_SCOPES,
  buildAuthorizeUrl,
  createCloudflareClient,
  createState,
  ensureDnsRecord,
  exchangeCodeForToken,
  findExactDnsRecord,
  findZone,
  getDnsRecordTarget,
  getZoneCandidates,
  verifyState,
};
