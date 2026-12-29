const assert = require("node:assert/strict");
const test = require("node:test");
const bcrypt = require("bcryptjs");
const { differenceInCalendarDays } = require("date-fns");

const links = require("../server/handlers/links.handler");
const query = require("../server/queries");
const domains = require("../server/handlers/domains.handler");
const users = require("../server/handlers/users.handler");
const utils = require("../server/utils");
const env = require("../server/env");

const { __proGuards: guards } = links;

const freeUser = {
  id: 1,
  email: "free@example.com",
  pro_status: "free",
  pro_expires_at: null,
};

const proUser = {
  id: 2,
  email: "pro@example.com",
  pro_status: "pro",
  pro_expires_at: new Date(Date.now() + 86400000).toISOString(),
};

const expiredProUser = {
  id: 4,
  email: "expired@example.com",
  pro_status: "pro",
  pro_expires_at: new Date(Date.now() - 86400000).toISOString(),
};

const adminUser = {
  id: 3,
  email: "admin@example.com",
  role: "ADMIN",
  pro_status: "free",
  pro_expires_at: null,
};

test("default link retention is 30 days anonymously and 120 days for free accounts", () => {
  const now = new Date("2026-08-04T12:00:00.000Z");
  const anonymousExpiry = new Date(guards.getDefaultLinkExpiry(null, now));
  const freeExpiry = new Date(guards.getDefaultLinkExpiry(freeUser, now));

  assert.equal(differenceInCalendarDays(anonymousExpiry, now), 30);
  assert.equal(differenceInCalendarDays(freeExpiry, now), 120);
  assert.equal(guards.getCreateExpireIn(proUser, null), null);
});

test("empty optional FinTag fees are stored as null", () => {
  assert.equal(guards.normalizeOptionalFintagFee(""), null);
  assert.equal(guards.normalizeOptionalFintagFee(null), null);
  assert.equal(guards.normalizeOptionalFintagFee("1.25"), "1.25");
});

test("free users do not advertise pro API features", () => {
  assert.equal(utils.hasProAccess(freeUser), false);
  assert.equal(utils.getApiKeyLimit(freeUser), 1);
  assert.deepEqual(utils.getProFeatureAccess(freeUser), {
    custom_addresses: false,
    custom_domains: false,
    password_protection: false,
    stats: false,
    expiration: false,
    favorites: false,
    gateways: false,
		media_player: false,
    fintag: false,
    fresh_links_control: false,
    directory_listing: false,
    paid_links: false,
  });
});

test("active pro users advertise pro API features", () => {
  assert.equal(utils.hasProAccess(proUser), true);
  assert.equal(utils.getApiKeyLimit(proUser), 20);
  assert.deepEqual(utils.getProFeatureAccess(proUser), {
    custom_addresses: true,
    custom_domains: true,
    password_protection: true,
    stats: true,
    expiration: true,
    favorites: true,
    gateways: true,
		media_player: true,
    fintag: true,
    fresh_links_control: true,
    directory_listing: true,
    paid_links: true,
  });
});

test("expired pro users do not advertise pro API features", () => {
  assert.equal(utils.hasProAccess(expiredProUser), false);
  assert.equal(utils.getApiKeyLimit(expiredProUser), 0);
  assert.deepEqual(utils.getProFeatureAccess(expiredProUser), {
    custom_addresses: false,
    custom_domains: false,
    password_protection: false,
    stats: false,
    expiration: false,
    favorites: false,
    gateways: false,
		media_player: false,
    fintag: false,
    fresh_links_control: false,
    directory_listing: false,
    paid_links: false,
  });
});

test("admins advertise pro API features without payment", () => {
  assert.equal(utils.hasProAccess(adminUser), true);
  assert.equal(utils.getApiKeyLimit(adminUser), 20);
  assert.deepEqual(utils.getProFeatureAccess(adminUser), {
    custom_addresses: true,
    custom_domains: true,
    password_protection: true,
    stats: true,
    expiration: true,
    favorites: true,
    gateways: true,
		media_player: true,
    fintag: true,
    fresh_links_control: true,
    directory_listing: true,
    paid_links: true,
  });
});

test("free users cannot use pro-only link API fields", () => {
  assert.throws(() => guards.assertCanUseCustomAddress(freeUser), /Pro/);
  assert.throws(() => guards.assertCanUsePasswordProtection(freeUser), /Pro/);
  assert.throws(() => guards.assertCanSetExpiration(freeUser), /Pro/);
  assert.throws(() => guards.assertCanFavorite(freeUser), /Pro/);
  assert.throws(() => guards.assertCanUseFintag(freeUser), /Pro/);
  assert.throws(() => guards.assertCanUseGatewayTarget("payto://ok/dee", true, freeUser), /Pro/);
  assert.throws(() => guards.getCreateExpireIn(freeUser, "30 days"), /Pro/);
});

test("pro users can use pro-only link API fields", () => {
  assert.doesNotThrow(() => guards.assertCanUseCustomAddress(proUser));
  assert.doesNotThrow(() => guards.assertCanUsePasswordProtection(proUser));
  assert.doesNotThrow(() => guards.assertCanSetExpiration(proUser));
  assert.doesNotThrow(() => guards.assertCanFavorite(proUser));
  assert.doesNotThrow(() => guards.assertCanUseFintag(proUser));
  assert.doesNotThrow(() => guards.assertCanUseGatewayTarget("payto://ok/dee", true, proUser));
  assert.doesNotThrow(() => guards.assertCanUseGatewayTarget("ipfs://bafybeigdyrzt", true, proUser));
  assert.equal(guards.getCreateExpireIn(proUser, undefined), null);
  assert.equal(guards.getCreateExpireIn(proUser, "30 days"), "30 days");
});

test("UTM parameters are normalized and forwarded to web destinations", () => {
	const utm = guards.getUTMParameters({
		utm_campaign: " Summer Launch ",
		utm_source: "Newsletter",
		utm_medium: "Email",
		utm_content: "Hero Button",
		utm_term: "Short Links",
		utm_unknown: "ignored"
	});

	assert.deepEqual(utm, {
		campaign: "summer launch",
		source: "newsletter",
		medium: "email",
		content: "hero button",
		term: "short links"
	});
	assert.equal(
		guards.appendUTMParameters("https://example.com/path?existing=yes", utm),
		"https://example.com/path?existing=yes&utm_campaign=summer+launch&utm_source=newsletter&utm_medium=email&utm_content=hero+button&utm_term=short+links"
	);
	assert.equal(
		guards.appendUTMParameters("https://example.com/path?utm_source=destination", utm),
		"https://example.com/path?utm_source=destination&utm_campaign=summer+launch&utm_medium=email&utm_content=hero+button&utm_term=short+links"
	);
	assert.equal(guards.appendUTMParameters("magnet:?xt=example", utm), "magnet:?xt=example");
});

test("short-link query parameters are added without replacing destination values", () => {
	assert.equal(
		guards.appendQueryParameters(
			"https://example.com/path?campaign=destination",
			{ campaign: "short-link", source: "newsletter", repeated: ["one", "two"] }
		),
		"https://example.com/path?campaign=destination&source=newsletter&repeated=one&repeated=two"
	);
	assert.equal(
		guards.appendQueryParameters(
			"https://example.com/path",
			{ request_id: "private", source: "newsletter" },
			["request_id"]
		),
		"https://example.com/path?source=newsletter"
	);
	assert.equal(
		guards.appendQueryParameters("payto://cb123/payment", { source: "newsletter" }),
		"payto://cb123/payment"
	);
});

function setTestDomains(t, payto, ipfs, magnet) {
	const previous = {
		DOMAINS_PAYTO: env.DOMAINS_PAYTO,
		DOMAINS_IPFS: env.DOMAINS_IPFS,
		DOMAINS_MAGNET: env.DOMAINS_MAGNET,
		ADDITIONAL_DOMAINS: env.ADDITIONAL_DOMAINS
	};
	t.after(() => Object.assign(env, previous));
	Object.assign(env, {
		DOMAINS_PAYTO: payto,
		DOMAINS_IPFS: ipfs,
		DOMAINS_MAGNET: magnet,
		ADDITIONAL_DOMAINS: ""
	});
}

test("protocol domains are mapped from environment variables", t => {
	setTestDomains(t, "payto.sk", "ipf.sx", "mgn.sk");
	assert.equal(utils.getAdditionalDomainProtocol("payto.sk"), "payto");
	assert.equal(utils.getAdditionalDomainProtocol("ipf.sx"), "ipfs");
	assert.equal(utils.getAdditionalDomainProtocol("mgn.sk"), "magnet");
	assert.equal(utils.getAdditionalDomainProtocol("short.example.com"), null);
	assert.deepEqual(utils.getAdditionalDomains(), ["payto.sk", "ipf.sx", "mgn.sk"]);
});

test("protocol-domain functionality is unavailable when variables are empty", t => {
	setTestDomains(t, "", "", "");
	assert.deepEqual(utils.getProtocolDomains(), []);
	assert.deepEqual(utils.getAdditionalDomains(), []);
	assert.equal(utils.getAdditionalDomainProtocol("payto.sk"), null);
});

test("generic additional domains are available without protocol restrictions", () => {
	const configured = env.ADDITIONAL_DOMAINS;
	try {
		env.ADDITIONAL_DOMAINS = "go.example.com, short.example.com";
		assert.deepEqual(utils.getGenericAdditionalDomains(), ["go.example.com", "short.example.com"]);
		assert.equal(utils.getAdditionalDomainProtocol("go.example.com"), null);
		assert.ok(utils.getAdditionalDomains().includes("go.example.com"));
	} finally {
		env.ADDITIONAL_DOMAINS = configured;
	}
});

test("protocol domain variables accept comma-separated domain lists", () => {
	const configured = env.DOMAINS_PAYTO;
	try {
		env.DOMAINS_PAYTO = "payto.sk, pay.example.com, payto.sk";
		assert.deepEqual(
			utils.getProtocolDomains().filter(item => item.protocol === "payto"),
			[
				{ domain: "payto.sk", protocol: "payto" },
				{ domain: "pay.example.com", protocol: "payto" }
			]
		);
		assert.equal(utils.getAdditionalDomainProtocol("pay.example.com"), "payto");
	} finally {
		env.DOMAINS_PAYTO = configured;
	}
});

test("pro users can favorite only their own links", async () => {
  const findLink = query.link.find;
  const updateLink = query.link.update;
  let findMatch;
  let updateMatch;
  let updateData;
  let payload;

  query.link.find = async match => {
    findMatch = match;
    return { id: 42, uuid: "favorite-link-id", user_id: proUser.id };
  };
  query.link.update = async (match, data) => {
    updateMatch = match;
    updateData = data;
    return [{
      id: 42,
      uuid: "favorite-link-id",
      user_id: proUser.id,
      address: "favorite",
      target: "https://example.com",
      created_at: new Date(),
      updated_at: new Date(),
      favorite: true,
    }];
  };

  const res = {
    status(code) {
      assert.equal(code, 200);
      return this;
    },
    send(data) {
      payload = data;
      return data;
    },
  };

  try {
    await links.favorite({
      body: { favorite: true },
      isHTML: false,
      params: { id: "favorite-link-id" },
      user: proUser,
    }, res);
  } finally {
    query.link.find = findLink;
    query.link.update = updateLink;
  }

  assert.deepEqual(findMatch, { uuid: "favorite-link-id", user_id: proUser.id });
  assert.deepEqual(updateMatch, { id: 42 });
  assert.deepEqual(updateData, { favorite: true });
  assert.equal(payload.favorite, true);
});

test("link listing forwards protocol filters and sort state", async () => {
  const getLinks = query.link.get;
  const totalLinks = query.link.total;
  let getParams;
  let totalParams;
  let payload;

  query.link.get = async (match, params) => {
    assert.deepEqual(match, { user_id: proUser.id });
    getParams = params;
    return [];
  };
  query.link.total = async (match, params) => {
    assert.deepEqual(match, { user_id: proUser.id });
    totalParams = params;
    return 0;
  };

  try {
    await links.get({
      context: { limit: 20, skip: 0 },
      isHTML: false,
      query: {
        direction: "asc",
        protocol: "magnet",
        sort: "target",
      },
      user: proUser,
    }, {
      send(data) {
        payload = data;
        return data;
      },
    });
  } finally {
    query.link.get = getLinks;
    query.link.total = totalLinks;
  }

  assert.deepEqual(getParams, {
    direction: "asc",
    includeEarnings: true,
    limit: 20,
    protocol: "magnet",
    search: undefined,
    skip: 0,
    sort: "target",
  });
  assert.deepEqual(totalParams, { protocol: "magnet", search: undefined });
  assert.equal(payload.protocol, "magnet");
  assert.equal(payload.sort, "target");
  assert.equal(payload.direction, "asc");
});

test("favorite sorting remains Pro-only", async () => {
  await assert.rejects(
    links.get({
      context: { limit: 10, skip: 0 },
      isHTML: false,
      query: { direction: "asc", sort: "favorite" },
      user: freeUser,
    }, {}),
    /Pro/
  );
});

test("earnings sorting remains Pro-only", async () => {
  await assert.rejects(
    links.get({
      context: { limit: 10, skip: 0 },
      isHTML: false,
      query: { direction: "desc", sort: "earnings" },
      user: freeUser,
    }, {}),
    /Pro/
  );
});

test("admin link listing forwards protocol filters and sort state", async () => {
  const getAdminLinks = query.link.getAdmin;
  const totalAdminLinks = query.link.totalAdmin;
  let getParams;
  let totalParams;
  let payload;

  query.link.getAdmin = async (match, params) => {
    assert.deepEqual(match, {});
    getParams = params;
    return [];
  };
  query.link.totalAdmin = async (match, params) => {
    assert.deepEqual(match, {});
    totalParams = params;
    return 0;
  };

  try {
    await links.getAdmin({
      context: { limit: 50, skip: 0 },
      isHTML: false,
      query: {
        direction: "desc",
        protocol: "ipfs",
        sort: "views",
      },
      user: adminUser,
    }, {
      send(data) {
        payload = data;
        return data;
      },
    });
  } finally {
    query.link.getAdmin = getAdminLinks;
    query.link.totalAdmin = totalAdminLinks;
  }

  assert.deepEqual(getParams, {
    direction: "desc",
    domain: undefined,
    limit: 50,
    protocol: "ipfs",
    search: undefined,
    skip: 0,
    sort: "views",
    user: undefined,
  });
  assert.deepEqual(totalParams, {
    domain: undefined,
    protocol: "ipfs",
    search: undefined,
    user: undefined,
  });
  assert.equal(payload.protocol, "ipfs");
  assert.equal(payload.sort, "views");
  assert.equal(payload.direction, "desc");
});

test("gateway API remains limited to PayTo and IPFS links", () => {
  assert.doesNotThrow(() => guards.assertCanUseGatewayTarget("https://example.com", false, proUser));
  assert.throws(() => guards.assertCanUseGatewayTarget("https://example.com", true, proUser), /PayTo or IPFS/);
  assert.throws(() => guards.assertCanUseGatewayTarget("magnet:?xt=urn:btih:abc", true, proUser), /PayTo or IPFS/);
});

test("embedded player remains limited to magnet links", () => {
	assert.doesNotThrow(() => guards.assertCanIncludePlayer("magnet:?xt=urn:btih:abc", true, proUser));
	assert.doesNotThrow(() => guards.assertCanIncludePlayer("https://example.com/video.mp4", false, freeUser));
	assert.throws(() => guards.assertCanIncludePlayer("magnet:?xt=urn:btih:abc", true, freeUser), /available with Pro/);
	assert.throws(() => guards.assertCanIncludePlayer("magnet:?xt=urn:btih:abc", true, null), /available with Pro/);
	assert.throws(() => guards.assertCanIncludePlayer("https://example.com/video.mp4", true, proUser), /magnet links/);
});

test("short-link query parameters do not alter magnet targets", () => {
	const target = "magnet:?xt=urn:btih:abc&dn=Example";
	assert.equal(guards.appendQueryParameters(target, { source: "short-link" }), target);
});

test("GET /users exposes pro API capabilities", async () => {
  const getDomains = query.domain.get;
  query.domain.get = async () => [
    {
      address: "links.example.com",
      uuid: "domain-uuid",
      homepage: "https://example.com",
    },
  ];

  let statusCode;
  let payload;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    send(data) {
      payload = data;
      return data;
    },
  };

  try {
    await users.get({ user: proUser }, res);
  } finally {
    query.domain.get = getDomains;
  }

  assert.equal(statusCode, 200);
  assert.equal(payload.email, proUser.email);
  assert.equal(payload.pro, true);
  assert.equal(payload.admin, false);
  assert.equal(payload.api_key_limit, 20);
  assert.deepEqual(payload.features, {
    custom_addresses: true,
    custom_domains: true,
    password_protection: true,
    stats: true,
    expiration: true,
    favorites: true,
    gateways: true,
		media_player: true,
    fintag: true,
    fresh_links_control: true,
    directory_listing: true,
    paid_links: true,
  });
  assert.deepEqual(payload.domains, [
    {
      custom: true,
      domain: "links.example.com",
      homepage: "https://example.com",
      id: "domain-uuid",
    },
  ]);
});

test("protected link API returns destination only with the correct password", async () => {
  const findLink = query.link.find;
  query.link.find = async () => ({
    uuid: "link-uuid",
    address: "secret",
    target: "https://example.com/private",
    password: await bcrypt.hash("correct-password", 4),
    use_gateway: false,
    user_id: null,
  });

  let statusCode;
  let payload;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    send(data) {
      payload = data;
      return data;
    },
  };

  try {
    await assert.rejects(
      () => links.redirectProtected({
        params: { id: "link-uuid" },
        body: { password: "wrong-password" },
        headers: {},
        get: () => undefined,
      }, res),
      /Password is not correct/
    );

    await links.redirectProtected({
      params: { id: "link-uuid" },
      body: { password: "correct-password" },
      headers: {},
      get: () => undefined,
    }, res);
  } finally {
    query.link.find = findLink;
  }

  assert.equal(statusCode, 200);
  assert.deepEqual(payload, { target: "https://example.com/private" });
});

test("short-address lookup returns target for non-protected links", async () => {
  const findLink = query.link.find;
  query.link.find = async match => ({
    uuid: "lookup-link-uuid",
    address: match.address,
    domain: null,
    domain_name: null,
    target: "https://example.com/public",
    password: null,
    use_gateway: false,
    banned: false,
  });

  let payload;
  const res = {
    status() {
      return this;
    },
    send(data) {
      payload = data;
      return data;
    },
  };

  try {
    await links.lookup({
      params: { address: "abc123" },
      query: {},
    }, res);
  } finally {
    query.link.find = findLink;
  }

  assert.equal(payload.address, "abc123");
  assert.equal(payload.id, "lookup-link-uuid");
  assert.equal(payload.password, false);
  assert.equal(payload.target, "https://example.com/public");
});

test("short-address lookup requires password for protected links", async () => {
  const hashedPassword = await bcrypt.hash("correct-password", 4);
  const findLink = query.link.find;
  query.link.find = async match => ({
    uuid: "lookup-protected-uuid",
    address: match.address,
    domain: null,
    domain_name: null,
    target: "https://example.com/secret",
    password: hashedPassword,
    use_gateway: false,
    banned: false,
  });

  let payload;
  const res = {
    status() {
      return this;
    },
    send(data) {
      payload = data;
      return data;
    },
  };

  try {
    await assert.rejects(
      () => links.lookup({
        params: { address: "secret" },
        query: {},
      }, res),
      /Password is required/
    );

    await links.lookupProtected({
      params: { address: "secret" },
      query: {},
      body: { password: "correct-password" },
    }, res);
  } finally {
    query.link.find = findLink;
  }

  assert.equal(payload.address, "secret");
  assert.equal(payload.password, true);
  assert.equal(payload.target, "https://example.com/secret");
});

test("custom domains are limited to 30 per pro account", async () => {
  const getDomains = query.domain.get;
  const addDomain = query.domain.add;
  query.domain.get = async () => Array.from({ length: 30 }, (_, index) => ({
    id: index + 1,
    address: `domain-${index + 1}.example.com`,
  }));
  query.domain.add = async () => {
    throw new Error("domain should not be added after limit is reached");
  };

  try {
    await assert.rejects(
      () => domains.add({
        body: {
          address: "overflow.example.com",
          homepage: "https://example.com",
        },
        isHTML: false,
        user: proUser,
      }, {}),
      /up to 30 custom domains/
    );
  } finally {
    query.domain.get = getDomains;
    query.domain.add = addDomain;
  }
});
