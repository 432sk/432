const query = require("../queries");
const { parseDatetime } = require("../utils");

const account = { name: "user", label: "Owner", placeholder: "Email or user ID" };
const access = { name: "banned", label: "Access", options: { "": "All access", false: "Allowed", true: "Banned" } };
const hasLinks = { name: "links", label: "Links", options: { "": "Any count", true: "With links", false: "No links" } };
const sections = {
	links: {
		name: "Links", icon: "link", search: "Search links or destinations",
		quick: { name: "protocol", label: "Type", options: { "": "All types", web: "Web", payto: "PayTo", ipfs: "IPFS", magnet: "Magnet" } },
		filters: [
			account, { name: "domain", label: "Domain", placeholder: "Domain name" }, access,
			{ name: "anonymous", label: "Created by", options: { "": "Everyone", false: "Accounts", true: "Anonymous" } },
			{ name: "has_domain", label: "Custom domain", options: { "": "Any", true: "Yes", false: "No" } }
		]
	},
	users: {
		name: "Users", icon: "users_round", search: "Search by email or user ID",
		quick: { name: "pro", label: "Plan", options: { "": "All plans", true: "Pro", false: "Free" } },
		filters: [
			{ name: "role", label: "Role", options: { "": "All roles", USER: "User", ADMIN: "Admin" } },
			{ name: "verified", label: "Verification", options: { "": "All users", true: "Verified", false: "Unverified" } },
			access, hasLinks,
			{ name: "domains", label: "Domains", options: { "": "Any count", true: "Has domains", false: "No domains" } }
		]
	},
	domains: {
		name: "Domains", icon: "globe", search: "Search domains or sites",
		quick: { name: "owner", label: "Ownership", options: { "": "All owners", true: "User owned", false: "System" } },
		filters: [account, access, hasLinks]
	},
	payments: {
		name: "Payments", icon: "credit_card", search: "Search paid links", searchKey: "link",
		filters: [account, { name: "core_id", label: "Merchant Core ID", placeholder: "Full or partial Core ID" }]
	},
	refunds: {
		name: "Refunds", icon: "undo_2", search: "Search emails, links or IDs",
		quick: { name: "status", label: "Email delivery", options: { "": "All statuses", pending: "Pending", sent: "Sent", failed: "Failed" } }
	}
};

const format = value => Number(value).toLocaleString("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 2 });

async function page(req, res) {
	const view = typeof req.query.view === "string" && Object.hasOwn(sections, req.query.view) ? req.query.view : "links";
	const section = sections[view];
	const counts = await query.admin.totals();
	const navigation = Object.entries(sections).map(([key, { name, icon }]) => ({
		key, name, icon: "icons/" + icon, active: view === key,
		total: format(counts[key]), shortTotal: counts[key] >= 1000 ? compact.format(counts[key]) : null,
		large: counts[key] >= 1000000
	}));
	res.set("Cache-Control", "private, no-store");
	if (req.get("HX-Target") === "admin-nav") {
		return res.render("partials/admin/table_tab", { layout: false, navigation, view });
	}

	const value = key => typeof req.query[key] === "string" ? req.query[key] : "";
	function field({ name, label, options, placeholder }) {
		return {
			name, label, placeholder, value: value(name),
			options: options && Object.entries(options).map(([key, text]) => ({ key, text, selected: value(name) === key }))
		};
	}
	const filters = section.filters?.map(field);
	const searchKey = section.searchKey || "search";
	res.render("admin", {
		title: "Admin · " + section.name, view, navigation,
		search: { name: searchKey, label: section.search, value: value(searchKey) },
		quick: section.quick && field(section.quick),
		filters, expanded: filters?.some(filter => filter.value)
	});
}

const types = new Map([
	["payto", ["PayTo", "icons/payto"]],
	["ipfs", ["IPFS", "icons/box"]],
	["magnet", ["Magnet", "icons/magnet"]]
]);

function linkRow(link) {
	const protocol = link.target.split(":", 1)[0].toLowerCase();
	const [kind, typeIcon] = types.get(protocol) || ["Web", "icons/link"];
	return {
		...link, kind, typeIcon, showEarnings: link.paid || link.successful_payments,
		expired: link.expire_in && parseDatetime(link.expire_in) <= new Date()
	};
}

// Show payment and refund times in the same time zone across database engines.
const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
function timestamp(value) {
	const date = parseDatetime(value);
	const iso = date.toISOString();
	return { day: day.format(date), time: iso.slice(11, 19) + " UTC", iso };
}

// All five HTML endpoints share the same pager. JSON responses keep their original shape.
function results(req, res, view, rows, total) {
	const { skip, limit } = req.context;
	const { name, icon, filters = [], quick, searchKey = "search" } = sections[view];
	const filtered = [searchKey, quick?.name, ...filters.map(field => field.name)].some(key => key && req.query[key]);
	res.set("Cache-Control", "private, no-store");
	if (view === "links") rows = rows.map(linkRow);
	if (view === "payments" || view === "refunds") {
		rows = rows.map(row => ({ ...row, timestamp: timestamp(row.created_at) }));
	}
	res.render("partials/admin/results", {
		view, name, icon: "icons/" + icon, currentUserId: req.user.id,
		rows, filtered,
		head: "admin/" + view + "/thead", row: "admin/" + view + "/tr",
		sort: req.query.sort, direction: req.query.direction,
		total, totalLabel: format(total), singular: view.slice(0, -1), skip, limit,
		start: format(rows.length ? skip + 1 : 0), end: format(Math.min(skip + limit, total)),
		multiplePages: total > limit, hasPrevious: skip > 0, hasNext: skip + limit < total
	});
}

module.exports = { page, results, timestamp };
