const query = require("../queries");
const utils = require("../utils");
const { categorySlug } = utils;
const seo = require("./seo.handler");
const lucide = require("lucide-static");

const TYPES = ["web", "ipfs", "payto", "magnet"];
const PAGE_SIZE = 20;

const CATEGORY_ICONS = {
	"Art": "Palette",
	"Artificial Intelligence": "BrainCircuit",
	"Books": "BookOpen",
	"Business": "BriefcaseBusiness",
	"Cars": "CarFront",
	"Community": "Users",
	"Crypto": "Bitcoin",
	"Culture": "Drama",
	"Design": "PenTool",
	"Do-It-Yourself (DIY)": "Wrench",
	"Education": "GraduationCap",
	"Hardware": "CircuitBoard",
	"Environment": "Leaf",
	"Fashion": "Shirt",
	"Finance": "Landmark",
	"Food": "Utensils",
	"Gaming": "Gamepad2",
	"Government": "Building2",
	"Health": "HeartPulse",
	"History": "ScrollText",
	"Home": "House",
	"Jobs": "SearchCheck",
	"Lifestyle": "Sparkles",
	"Videos": "Film",
	"Music": "Music2",
	"News": "Newspaper",
	"Nonprofits": "HandHeart",
	"Open Source": "Code2",
	"Images": "Images",
	"Podcasts": "Podcast",
	"Politics": "Vote",
	"Science": "FlaskConical",
	"Shopping": "ShoppingBag",
	"Society": "HeartHandshake",
	"Software": "Laptop",
	"Sports": "Trophy",
	"Technology": "Cpu",
	"Travel": "Plane",
	"Other": "CircleEllipsis"
};

function withCategoryIcon(category) {
	const iconName = CATEGORY_ICONS[category.name] || "Folder";
	return {
		...category,
		slug: categorySlug(category.name),
		icon: lucide[iconName] || lucide.Folder
	};
}

function parsePaidFilter(value) {
	if (value === undefined) return null;
	const normalized = String(value).toLowerCase();
	if (normalized === "0" || normalized === "false") return false;
	if (normalized === "1" || normalized === "true") return true;
	return null;
}

function parseOptions(req) {
	const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
	const type = TYPES.includes(req.query.type) ? req.query.type : null;
	const paid = parsePaidFilter(req.query.paid);
	const nonPaid = paid === false ||
		req.query.non_paid === "true" ||
		req.query.non_paid === "on";
	return {
		page,
		type,
		paid: nonPaid ? false : true,
		non_paid: nonPaid,
		limit: PAGE_SIZE,
		offset: (page - 1) * PAGE_SIZE,
		sort: req.query.by === "latest" || req.query.sort === "latest" ? "latest" : "top"
	};
}

function linkType(target) {
	const value = String(target || "").toLowerCase();
	if (value.startsWith("ipfs:")) return "ipfs";
	if (value.startsWith("payto:")) return "payto";
	if (value.startsWith("magnet:")) return "magnet";
	return "web";
}

function serialize(link) {
	const item = utils.sanitize.link(link);
	item.type = linkType(link.target);
	item.payment_amount = link.paid ? Number(link.payment_amount) : null;
	item.payment_amount_formatted = link.paid ? utils.formatCurrency(link.payment_amount, "USDX") : null;
	item.payment_currency = link.paid ? "USDX" : null;
	if (link.paid) delete item.target;
	return item;
}

function viewModel(req, data, total, title) {
	const options = parseOptions(req);
	const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	return {
		title,
		links: data.map(serialize),
		total,
		page: options.page,
		pages,
		has_previous: options.page > 1,
		has_next: options.page < pages,
		previous_page: options.page - 1,
		next_page: options.page + 1,
		type: options.type || "all",
		paid_filter: options.paid ? "1" : "0",
		non_paid: options.non_paid,
		type_all: !options.type,
		type_web: options.type === "web",
		type_ipfs: options.type === "ipfs",
		type_payto: options.type === "payto",
		type_magnet: options.type === "magnet",
		sort: options.sort,
		sort_top: options.sort === "top",
		sort_latest: options.sort === "latest",
		by: options.sort === "latest" ? "latest" : "popular"
	};
}

function selectedSubcategorySlugs(value) {
	const values = Array.isArray(value) ? value : value ? [value] : [];
	return [...new Set(values.flatMap(item => String(item).split(",")).map(categorySlug).filter(Boolean))];
}

function paginationQuery(req, page) {
	const query = new URLSearchParams();
	Object.entries(req.query).forEach(([name, rawValue]) => {
		if (name === "page") return;
		const values = Array.isArray(rawValue) ? rawValue : [rawValue];
		values.forEach(value => query.append(name, value));
	});
	query.set("page", page);
	return query.toString();
}

async function fresh(req, res) {
	const options = parseOptions(req);
	const currentUser = req.user ? await query.user.find({ id: req.user.id }) : null;
	options.exclude_adult = !currentUser?.adult_content_enabled;
	options.sort = "latest";
	options.limit = Math.min(PAGE_SIZE, 100 - options.offset);
	const [data, rawTotal] = await Promise.all([
		options.limit > 0 ? query.link.getFresh(options) : [],
		query.link.totalFresh(options)
	]);
	const total = Math.min(100, rawTotal);
	const model = viewModel(req, data, total, "Fresh links");
	model.sort = "latest";
	model.sort_top = false;
	model.sort_latest = true;
	model.hide_sort = true;
	model.previous_query = paginationQuery(req, model.previous_page);
	model.next_query = paginationQuery(req, model.next_page);
	if (req.isHTML) {
		seo.listingMetadata(req, res, model);
		return res.render("fresh", model);
	}
	res.json({
		total,
		page: model.page,
		limit: PAGE_SIZE,
		choices: { type: ["all", ...TYPES], paid: [0, 1] },
		data: model.links
	});
}

async function categories(req, res) {
	const [categories, subcategories] = await Promise.all([
		query.link.getDirectoryCategories(),
		query.link.getDirectorySubcategories()
	]);
	const items = categories.map(category => withCategoryIcon({
		...category,
		topics: subcategories
			.filter(topic => Number(topic.category_id) === Number(category.id) && (!topic.adult || !!req.user?.adult_content_enabled))
			.map(topic => ({ id: topic.id, name: topic.name, slug: categorySlug(topic.name), adult: !!topic.adult }))
	}));
	if (req.isHTML) return res.render("directory", {
		title: "Directory",
		categories: items
	});
	const data = items.map(({ icon, ...category }) => category);
	res.json({
		choices: {
			categories: data.map(category => category.slug),
			topics: Object.fromEntries(data.map(category => [
				category.slug,
				category.topics.map(topic => topic.slug)
			]))
		},
		data
	});
}

async function directory(req, res) {
	const categories = await query.link.getDirectoryCategories();
	const requestedCategory = String(req.params.category || "").toLowerCase();
	const category = categories.find(item => categorySlug(item.name) === requestedCategory);
	if (!category && /^\d+$/.test(requestedCategory)) {
		const legacyCategory = categories.find(item => Number(item.id) === Number(requestedCategory));
		if (legacyCategory && req.isHTML) {
			const queryString = new URLSearchParams(req.query).toString();
			return res.redirect(301,
				`/directory/${categorySlug(legacyCategory.name)}${queryString ? `?${queryString}` : ""}`);
		}
	}
	if (!category) return res.status(404).json({ error: "Directory category not found." });
	const categoryId = category.id;
	const options = parseOptions(req);
	const allSubcategories = await query.link.getDirectorySubcategories(categoryId);
	const requestedSubcategories = selectedSubcategorySlugs(req.query.topics ?? req.query.subcategory);
	const showAdult = !!req.user?.adult_content_enabled;
	const visibleSubcategories = allSubcategories.filter(item => !item.adult || showAdult);
	const selectedSubcategories = visibleSubcategories.filter(item =>
		requestedSubcategories.includes(categorySlug(item.name)) && (!item.adult || showAdult)
	);
	options.subcategory_ids = selectedSubcategories.map(item => item.id);
	options.exclude_adult = !showAdult;
	const [data, total] = await Promise.all([
		query.link.getDirectoryLinks(categoryId, options),
		query.link.totalDirectoryLinks(categoryId, options)
	]);
	const model = {
		...viewModel(req, data, total, category.name),
		category: withCategoryIcon(category),
		has_subcategories: visibleSubcategories.length > 0,
		subcategories: visibleSubcategories.map(item => ({
			...item,
			slug: categorySlug(item.name),
			selected: selectedSubcategories.some(selected => selected.id === item.id)
		})),
		topics_filter: selectedSubcategories.map(item => categorySlug(item.name)).join(","),
		selected_topic_summary: selectedSubcategories.map(item => item.name).sort((a, b) => a.localeCompare(b)).join(", "),
		previous_query: paginationQuery(req, Math.max(1, options.page - 1)),
		next_query: paginationQuery(req, options.page + 1)
	};
	if (req.isHTML) {
		seo.listingMetadata(req, res, model);
		return res.render("directory-category", model);
	}
	res.json({
		category: {
			...category,
			slug: categorySlug(category.name),
			topics: model.subcategories.map(({ id, name, slug, adult }) => ({ id, name, slug, adult: !!adult }))
		},
		total,
		page: model.page,
		limit: PAGE_SIZE,
		choices: {
			by: ["popular", "latest"],
			type: ["all", ...TYPES],
			paid: [0, 1],
			topics: model.subcategories.map(item => item.slug)
		},
		data: model.links
	});
}

module.exports = {
	fresh,
	categories,
	directory,
	__testing: {
		categorySlug,
		parsePaidFilter,
		selectedSubcategorySlugs
	}
};
