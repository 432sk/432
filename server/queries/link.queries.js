const { filterUser, filterLink } = require("./admin.queries");
const bcrypt = require("bcryptjs");
const { subDays } = require("date-fns");

const utils = require("../utils");
const redis = require("../redis");
const knex = require("../knex");
const checkout = require("./checkout.queries");
const env = require("../env");
const { ROLES } = require("../consts");

const CustomError = utils.CustomError;

const selectable = [
  "links.id",
  "links.address",
  "links.banned",
  "links.created_at",
  "links.domain_id",
  "links.domain_name",
  "links.updated_at",
  "links.password",
  "links.description",
  "links.expire_in",
  "links.favorite",
  "links.target",
  "links.use_gateway",
	"links.payment_format",
	"links.include_player",
  "links.fintag_ican_xcb",
  "links.fintag_defi_fee",
  "links.fresh",
  "links.directory_category_id",
  "links.paid",
  "links.payment_core_id",
  "links.payment_amount",
  "links.visit_count",
  "links.user_id",
  "links.uuid",
  "domains.address as domain"
];

const selectable_admin = [
  ...selectable,
  "users.email as email"
];

function normalizeMatch(match) {
  const newMatch = { ...match };

  if (newMatch.address) {
    newMatch["links.address"] = newMatch.address;
    delete newMatch.address;
  }

  if (newMatch.user_id) {
    newMatch["links.user_id"] = newMatch.user_id;
    delete newMatch.user_id;
  }

  if (newMatch.id) {
    newMatch["links.id"] = newMatch.id;
    delete newMatch.id;
  }

  if (newMatch.uuid) {
    newMatch["links.uuid"] = newMatch.uuid;
    delete newMatch.uuid;
  }

  if (newMatch.banned !== undefined) {
    newMatch["links.banned"] = newMatch.banned;
    delete newMatch.banned;
  }

  return newMatch;
}

function applyProtocolFilter(query, protocol) {
	if (protocol === "web") {
		query.where(builder => {
			builder
				.whereRaw("lower(links.target) like ?", ["http://%"])
				.orWhereRaw("lower(links.target) like ?", ["https://%"]);
		});
	} else if (protocol === "payto") {
		query.whereRaw("lower(links.target) like ?", ["payto:%"]);
	} else if (protocol === "ipfs") {
		query.whereRaw("lower(links.target) like ?", ["ipfs:%"]);
	} else if (protocol === "magnet") {
		query.whereRaw("lower(links.target) like ?", ["magnet:%"]);
	}
}

function applyListFilters(query, params = {}) {
	if (params.search) {
		query[knex.compatibleILIKE](
			knex.raw("concat_ws(' ', description, links.address, target, domains.address)"),
			"%" + params.search + "%"
		);
	}

	applyProtocolFilter(query, params.protocol);
}

function applyListSort(query, sort, direction) {
	if (!sort || !direction) {
		query.orderBy("links.id", "desc");
		return;
	}

	const columns = {
		created_at: "links.created_at",
		earnings: "earnings",
		favorite: "links.favorite",
		short_link: "links.address",
		views: "links.visit_count",
	};

	if (sort === "target") {
		query.orderByRaw(`case
			when lower(links.target) like 'https://%' then substr(lower(links.target), 9)
			when lower(links.target) like 'http://%' then substr(lower(links.target), 8)
			else lower(links.target)
		end ${direction}`);
	} else {
		query.orderBy(columns[sort], direction);
	}

  query.orderBy("links.id", "desc");
}

function addEarnings(query) {
  const paymentTotals = knex("paid_link_payments")
    .select("link_id")
    .sum("amount as earnings")
    .count("transaction_id as successful_payments")
    .groupBy("link_id")
    .as("payment_totals");
  query
    .select(
      knex.raw("coalesce(payment_totals.earnings, 0) as earnings"),
      knex.raw("coalesce(payment_totals.successful_payments, 0) as successful_payments")
    )
    .leftJoin(paymentTotals, "links.id", "payment_totals.link_id");
}

async function total(match, params) {
  const normalizedMatch = normalizeMatch(match);
  const query = knex("links");

  Object.entries(normalizedMatch).forEach(([key, value]) => {
    query.andWhere(key, ...(Array.isArray(value) ? value : [value]));
  });

  applyListFilters(query, params);
  query.leftJoin("domains", "links.domain_id", "domains.id");
  query.count("* as count");

  const [{ count }] = await query;

  return typeof count === "number" ? count : parseInt(count);
}

function adminLinks(match, params) {
	const query = knex("links")
		.leftJoin("domains", "links.domain_id", "domains.id")
		.leftJoin("users", "links.user_id", "users.id");

	for (const [key, value] of Object.entries(normalizeMatch(match))) {
		query.andWhere(key, ...(Array.isArray(value) ? value : [value]));
	}
	filterUser(query, params.user, "links.user_id");
	filterLink(query, params.search);
	if (params.domain) {
		query[knex.compatibleILIKE](knex.raw("coalesce(domains.address, links.domain_name)"), "%" + params.domain + "%");
	}
	applyProtocolFilter(query, params.protocol);
	return query;
}

async function totalAdmin(match, params = {}) {
	const [{ count }] = await adminLinks(match, params).count("* as count");
	return Number(count);
}

async function get(match, params) {
  const query = knex("links")
    .select(...selectable)
    .where(normalizeMatch(match))
    .offset(params.skip)
    .limit(params.limit);

  query.leftJoin("domains", "links.domain_id", "domains.id");
  if (params.includeEarnings) {
    addEarnings(query);
  }
  applyListFilters(query, params);
  applyListSort(query, params.sort, params.direction);

  return query;
}

async function getAdmin(match, params) {
	const query = adminLinks(match, params)
		.select(...selectable_admin)
		.offset(params.skip)
		.limit(params.limit);
	addEarnings(query);
	applyListSort(query, params.sort, params.direction);
	return query;
}

async function find(match) {
  if (match.address && match.domain_id !== undefined && env.REDIS_ENABLED) {
    const key = redis.key.link(match.address, match.domain_id, match.domain_name);
    const cachedLink = await redis.client.get(key);
    if (cachedLink) return JSON.parse(cachedLink);
  }

  const link = await knex("links")
    .select(...selectable)
    .where(normalizeMatch(match))
    .leftJoin("domains", "links.domain_id", "domains.id")
    .first();

  if (link && env.REDIS_ENABLED) {
    const key = redis.key.link(link.address, link.domain_id, link.domain_name);
    redis.client.set(key, JSON.stringify(link), "EX", 60 * 15);
  }

  return link;
}

async function create(params) {
  let encryptedPassword = null;

  if (params.password) {
    const salt = await bcrypt.genSalt(12);
    encryptedPassword = await bcrypt.hash(params.password, salt);
  }

  let [link] = await knex(
    "links"
  ).insert(
    {
      password: encryptedPassword,
      domain_id: params.domain_id || null,
      domain_name: params.domain_name || null,
      user_id: params.user_id || null,
      address: params.address,
      description: params.description || null,
      expire_in: params.expire_in || null,
      favorite: !!params.favorite,
      target: params.target,
      use_gateway: !!params.use_gateway,
		payment_format: params.payment_format || "payto",
		include_player: !!params.include_player,
      fintag_ican_xcb: params.fintag_ican_xcb || null,
      fintag_defi_fee: params.fintag_defi_fee === "" ? null : params.fintag_defi_fee ?? null,
      fresh: !!params.fresh,
      directory_category_id: params.directory_category_id || null,
      paid: !!params.paid,
      payment_core_id: params.payment_core_id || null,
      payment_amount: params.payment_amount ?? null
    },
    "*"
  );

  // mysql doesn't return the whole link, but rather the id number only
  // so we need to fetch the link ourselves
  if (typeof link === "number") {
    link = await knex("links").where("id", link).first();
  }

  return link;
}

async function remove(match) {
  const link = await knex("links").where(match).first();

  if (!link) {
    return { isRemoved: false, error: "Could not find the link.", link: null }
  }

  const deletedLink = await knex("links").where("id", link.id).delete();

  if (env.REDIS_ENABLED) {
    redis.remove.link(link);
  }

  return { isRemoved: !!deletedLink, link };
}

async function batchRemove(match) {
  const query = knex("links");

  Object.entries(match).forEach(([key, value]) => {
    query.andWhere(key, ...(Array.isArray(value) ? value : [value]));
  });

  const links = await query.clone();

  await query.delete();

  if (env.REDIS_ENABLED) {
    links.forEach(redis.remove.link);
  }
}

async function batchRemoveExpiredNonPro(cutoffDate = new Date()) {
  const cutoff = utils.dateToUTC(cutoffDate);
  const anonymousCutoff = utils.dateToUTC(
    subDays(cutoffDate, env.ANONYMOUS_LINK_EXPIRATION_DAYS)
  );
  const query = knex("links")
    .leftJoin("users", "links.user_id", "users.id")
    .where(builder => {
      builder
        .where(anonymous => {
          anonymous
            .whereNull("links.user_id")
            .where("links.created_at", "<", anonymousCutoff);
        })
        .orWhere(orphaned => {
          orphaned
            .whereNotNull("links.user_id")
            .whereNull("users.id")
            .whereNotNull("links.expire_in")
            .where("links.expire_in", "<", cutoff);
        })
        .orWhere(inner => {
          inner
            .whereNotNull("links.expire_in")
            .where("links.expire_in", "<", cutoff)
            .whereNotNull("users.id")
            .whereNot("users.role", ROLES.ADMIN)
            .where(pro => {
              pro
                .whereNotIn("users.pro_status", ["pro", "pro_plus"])
                .orWhereNull("users.pro_status")
                .orWhere(expired => {
                  expired
                    .whereNotNull("users.pro_expires_at")
                    .where("users.pro_expires_at", "<", cutoff);
                });
            });
        });
    });

  const links = await query
    .clone()
    .select("links.*");

  if (!links.length) return 0;

  const deletedCount = await knex("links")
    .whereIn("id", links.map(link => link.id))
    .delete();

  if (env.REDIS_ENABLED) {
    links.forEach(redis.remove.link);
  }

  return deletedCount;
}

async function update(match, update) {
  if (update.password) {
    const salt = await bcrypt.genSalt(12);
    update.password = await bcrypt.hash(update.password, salt);
  }

  // if the links' adddress or domain is changed,
  // make sure to delete the original links from cache
  let links = []
  if (env.REDIS_ENABLED && (update.address || update.domain_id || update.use_gateway !== undefined || update.payment_format !== undefined || update.include_player !== undefined)) {
    links = await knex("links").select('*').where(match);
  }

  await knex("links")
    .where(match)
    .update({ ...update, updated_at: utils.dateToUTC(new Date()) });

  const updated_links = await knex("links")
    .select(selectable)
    .where(normalizeMatch(match))
    .leftJoin("domains", "links.domain_id", "domains.id");

  if (env.REDIS_ENABLED) {
    links.forEach(redis.remove.link);
    updated_links.forEach(redis.remove.link);
  }

  return updated_links;
}

function incrementVisit(match) {
  return knex("links").where(match).increment("visit_count", 1);
}

function publicBaseQuery() {
	return knex("links")
		.select(...selectable, "directory_categories.name as category")
		.leftJoin("domains", "links.domain_id", "domains.id")
		.leftJoin("directory_categories", "links.directory_category_id", "directory_categories.id")
		.where("links.banned", false)
		.whereNull("links.password")
		.where(builder => {
			builder.whereNull("links.expire_in").orWhere("links.expire_in", ">", utils.dateToUTC(new Date()));
		});
}

function applyPublicFilters(builder, params = {}) {
	applyProtocolFilter(builder, params.type);
	if (params.non_paid) builder.where("links.paid", false);
	if (params.subcategory_ids?.length) {
		builder.whereExists(function() {
			this.select(knex.raw("1"))
				.from("link_directory_subcategories as selected_subcategories")
				.whereRaw("selected_subcategories.link_id = links.id")
				.whereIn("selected_subcategories.subcategory_id", params.subcategory_ids);
		});
	}
	if (params.exclude_adult) {
		builder.whereNotExists(function() {
			this.select(knex.raw("1"))
				.from("link_directory_subcategories as adult_links")
				.join("directory_subcategories as adult_subcategories", "adult_subcategories.id", "adult_links.subcategory_id")
				.whereRaw("adult_links.link_id = links.id")
				.where("adult_subcategories.adult", true);
		});
	}
}

function applyDirectoryOrder(builder, sort) {
	if (sort === "latest") return builder.orderBy("links.created_at", "desc").orderBy("links.id", "desc");
	return builder.orderBy("links.visit_count", "desc").orderBy("links.id", "desc");
}

async function getFresh(params = {}) {
	const builder = publicBaseQuery().where("links.fresh", true);
	applyPublicFilters(builder, params);
	return applyDirectoryOrder(builder, params.sort || "latest").limit(params.limit).offset(params.offset);
}

async function totalFresh(params = {}) {
	const builder = publicBaseQuery().clearSelect().count("* as count").where("links.fresh", true);
	applyPublicFilters(builder, params);
	const [{ count }] = await builder;
	return Number(count);
}

// Use the same visibility rules as the directory a signed-out visitor sees.
function getPublicCategoryNames() {
	const builder = publicBaseQuery().clearSelect().where("directory_categories.active", true);
	applyPublicFilters(builder, { exclude_adult: true });
	return builder.distinct().orderBy("directory_categories.name").pluck("directory_categories.name");
}

async function getDirectoryCategories() {
	return knex("directory_categories")
		.select("directory_categories.id", "directory_categories.name")
		.count("links.id as link_count")
		.leftJoin("links", function() {
			this.on("links.directory_category_id", "directory_categories.id")
				.andOnVal("links.banned", false)
				.andOnNull("links.password");
		})
		.where("directory_categories.active", true)
		.groupBy("directory_categories.id", "directory_categories.name")
		.orderByRaw("case when directory_categories.name = ? then 1 else 0 end asc", ["Other"])
		.orderBy("directory_categories.name", "asc");
}

async function getDirectorySubcategories(categoryId) {
	const builder = knex("directory_subcategories")
		.select("id", "category_id", "name", "adult")
		.where({ active: true });
	if (categoryId) builder.where({ category_id: categoryId });
	return builder.orderBy("adult", "asc").orderBy("name", "asc");
}

async function getLinkDirectorySubcategories(linkId) {
	return knex("link_directory_subcategories")
		.select("subcategory_id")
		.where({ link_id: linkId });
}

async function setLinkDirectorySubcategories(linkId, subcategoryIds = []) {
	await knex.transaction(async trx => {
		await trx("link_directory_subcategories").where({ link_id: linkId }).delete();
		if (subcategoryIds.length) {
			await trx("link_directory_subcategories").insert(
				subcategoryIds.map(subcategory_id => ({ link_id: linkId, subcategory_id }))
			);
		}
	});
}

async function getDirectoryLinks(categoryId, params = {}) {
	const builder = publicBaseQuery().where("links.directory_category_id", categoryId);
	applyPublicFilters(builder, params);
	return applyDirectoryOrder(builder, params.sort)
		.limit(params.limit).offset(params.offset);
}

async function totalDirectoryLinks(categoryId, params = {}) {
	const builder = publicBaseQuery().clearSelect().count("* as count")
		.where("links.directory_category_id", categoryId);
	applyPublicFilters(builder, params);
	const [{ count }] = await builder;
	return Number(count);
}

async function recordPaidLinkPayment({ checkoutId, transactionId, linkId, amount, currency }) {
	return knex.transaction(async trx => {
		if (!await checkout.confirm(trx, checkoutId, transactionId)) return false;
		await trx("paid_link_payments").insert({
			transaction_id: transactionId,
			link_id: linkId,
			amount,
			currency
		});
		return true;
	});
}

async function claimPaidLinkPayment(linkId, transactionId) {
	if (!transactionId) return false;
	const claimed = await knex("paid_link_payments")
		.where({ link_id: linkId, transaction_id: transactionId })
		.whereNull("used_at")
		.update({ used_at: utils.dateToUTC(new Date()) });
	return claimed === 1;
}

function findByShortAddress({ address, host }) {
	const requestedHost = (host || env.DEFAULT_DOMAIN).toLowerCase();
	const query = knex("links")
		.select(...selectable)
		.leftJoin("domains", "links.domain_id", "domains.id")
		.where("links.address", address);

	query.where(builder => {
		builder
			.where("domains.address", requestedHost)
			.orWhere("links.domain_name", requestedHost);
		if (requestedHost === env.DEFAULT_DOMAIN.toLowerCase()) {
			builder.orWhere(defaultDomain => {
				defaultDomain
					.whereNull("links.domain_id")
					.whereNull("links.domain_name");
			});
		}
	});

	return query.first();
}

module.exports = {
  normalizeMatch,
  batchRemove,
  batchRemoveExpiredNonPro,
  create,
  find,
  get,
  getAdmin,
  incrementVisit,
  remove,
  total,
  totalAdmin,
  update,
  getFresh,
  totalFresh,
	getPublicCategoryNames,
  getDirectoryCategories,
	getDirectorySubcategories,
	getLinkDirectorySubcategories,
	setLinkDirectorySubcategories,
  getDirectoryLinks,
  totalDirectoryLinks,
  recordPaidLinkPayment,
  claimPaidLinkPayment,
  findByShortAddress,
}
