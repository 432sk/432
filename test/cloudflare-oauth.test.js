const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createState,
  ensureDnsRecord,
  verifyState,
} = require("../server/cloudflare-oauth");

function createClient(handler) {
  return {
    calls: [],
    async request(path, options = {}) {
      this.calls.push({ path, options });
      return handler(path, options, this.calls);
    },
  };
}

const env = {
  DEFAULT_DOMAIN: "432.sk",
  SERVER_CNAME_ADDRESS: "custom.432.sk",
};

const domain = {
  address: "atom.camp",
};

test("Cloudflare DNS record is created when the zone exists and no exact record exists", async () => {
  const client = createClient(async (path, options) => {
    if (path.startsWith("/zones?name=atom.camp")) {
      return { result: [{ id: "zone-id", name: "atom.camp" }] };
    }
    if (path.startsWith("/zones/zone-id/dns_records?")) {
      return { result: [] };
    }
    if (path === "/zones/zone-id/dns_records" && options.method === "POST") {
      return { result: { id: "record-id", ...JSON.parse(options.body) } };
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  const result = await ensureDnsRecord(client, domain, env);

  assert.equal(result.created, true);
  assert.equal(result.record.name, "atom.camp");
  assert.equal(result.record.content, "custom.432.sk");
});

test("Cloudflare OAuth state rejects invalid signatures", () => {
  const state = createState({ domain_uuid: "domain-id", user_id: 10 }, "secret");

  assert.throws(
    () => verifyState(`${state}x`, "secret"),
    /Invalid OAuth state/
  );
});

test("Cloudflare DNS setup fails when the customer zone is missing", async () => {
  const client = createClient(async (path) => {
    if (path.startsWith("/zones?")) return { result: [] };
    throw new Error(`Unexpected request: ${path}`);
  });

  await assert.rejects(
    ensureDnsRecord(client, domain, env),
    /Cloudflare zone was not found/
  );
});

test("Cloudflare DNS setup treats an exact existing record as success", async () => {
  const existingRecord = {
    id: "existing-id",
    type: "CNAME",
    name: "atom.camp",
    content: "custom.432.sk",
  };
  const client = createClient(async (path) => {
    if (path.startsWith("/zones?name=atom.camp")) {
      return { result: [{ id: "zone-id", name: "atom.camp" }] };
    }
    if (path.startsWith("/zones/zone-id/dns_records?")) {
      return { result: [existingRecord] };
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  const result = await ensureDnsRecord(client, domain, env);

  assert.equal(result.created, false);
  assert.equal(result.existing, true);
  assert.equal(result.record.id, "existing-id");
  assert.equal(client.calls.some(call => call.options.method === "POST"), false);
});

test("Cloudflare DNS setup surfaces Cloudflare API failures", async () => {
  const client = createClient(async (path, options) => {
    if (path.startsWith("/zones?name=atom.camp")) {
      return { result: [{ id: "zone-id", name: "atom.camp" }] };
    }
    if (path.startsWith("/zones/zone-id/dns_records?")) {
      return { result: [] };
    }
    if (path === "/zones/zone-id/dns_records" && options.method === "POST") {
      throw new Error("Cloudflare rejected the DNS record.");
    }
    throw new Error(`Unexpected request: ${path}`);
  });

  await assert.rejects(
    ensureDnsRecord(client, domain, env),
    /Cloudflare rejected/
  );
});
