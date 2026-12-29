const { addMilliseconds } = require("date-fns");
const { body, param, query: queryValidator } = require("express-validator");
const promisify = require("node:util").promisify;
const dns = require("node:dns");
const URL = require("node:url");
const ms = require("ms");
const ICAN = require("@blockchainhub/ican");

const { ABUSE_SUBJECTS, ROLES } = require("../consts");
const query = require("../queries");
const utils = require("../utils");
const env = require("../env");
const { isPublicDestination } = require("../utils/public-destination");

const dnsLookup = promisify(dns.lookup);

const checkUser = (value, { req }) => !!req.user;
const sanitizeCheckbox = value => value === true || value === "on" || value;
const isChecked = value => value === true || value === "true" || value === "on";
const startsWithProtocol = (value, protocol) => {
	const prefix = protocol === "magnet" ? "magnet:" : `${protocol}://`;
	return String(value || "").toLowerCase().startsWith(prefix);
};
const checkPro = (value, { req }) => utils.hasProAccess(req.user);
const isValidFee = value => {
  if (!/^(?:\d{1,2}(?:\.\d{1,2})?|100(?:\.0{1,2})?)$/.test(String(value))) return false;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 100;
};
const sanitizeFee = value => Number(value).toFixed(2);
const checkDirectoryCategory = async value => {
	if (!value) return true;
	const categories = await query.link.getDirectoryCategories();
	return categories.some(category => Number(category.id) === Number(value));
};
const normalizeSubcategoryIds = value => {
	const values = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
	return [...new Set(values.filter(item => item !== "").map(Number).filter(Number.isInteger))];
};
const checkDirectorySubcategories = async (ids, { req }) => {
	if (!ids.length) return true;
	if (!req.body.directory_category_id) return false;
	const subcategories = await query.link.getDirectorySubcategories(req.body.directory_category_id);
	return ids.every(id => subcategories.some(item => Number(item.id) === Number(id)));
};

const discoveryFields = [
	body("fresh").optional({ nullable: true }).customSanitizer(sanitizeCheckbox).isBoolean()
		.withMessage("Fresh-link visibility must be boolean."),
	body("directory_category_id").optional({ nullable: true, checkFalsy: true }).custom(checkPro)
		.withMessage("Directory listings are available with Pro.").isInt({ min: 1 }).toInt()
		.custom(checkDirectoryCategory).withMessage("Directory category is invalid."),
	body("directory_subcategory_ids").optional({ nullable: true })
		.custom(checkPro).withMessage("Directory listings are available with Pro.")
		.customSanitizer(normalizeSubcategoryIds)
		.custom(checkDirectorySubcategories).withMessage("Directory subcategory is invalid."),
	body("paid").optional({ nullable: true }).customSanitizer(sanitizeCheckbox).isBoolean()
		.custom(checkPro).withMessage("Paid links are available with Pro.")
		.custom((value, { req }) => !isChecked(value) || !req.body.password)
		.withMessage("Paid links cannot be password protected."),
	body("payment_core_id").if((value, { req }) => isChecked(req.body.paid)).custom(checkPro)
		.withMessage("Paid links are available with Pro.").notEmpty()
		.withMessage("Core ID is required for paid links.").bail().isString().trim()
		.custom(value => ICAN.isValid(value, "main")).withMessage("Payment Core ID is invalid."),
	body("payment_amount").if((value, { req }) => isChecked(req.body.paid)).custom(checkPro)
		.withMessage("Paid links are available with Pro.").notEmpty()
		.withMessage("Price is required for paid links.").bail()
		.custom(value => /^\d+(?:\.\d{1,2})?$/.test(String(value)))
		.withMessage("Price can have at most two decimal places.").bail()
		.isFloat({ min: 0.01, max: env.PAID_LINK_MAX_AMOUNT }).toFloat()
		.withMessage(`Price must be between 0.01 and ${env.PAID_LINK_MAX_AMOUNT.toFixed(2)} USDX.`)
];

const editDiscoveryFields = [
	body("fresh").not().exists()
		.withMessage("Fresh-link visibility can only be set when creating a link."),
	...discoveryFields.slice(1)
];

const createLink = [
  ...discoveryFields,
  body("target")
    .exists({ checkNull: true, checkFalsy: true })
    .withMessage("Target is missing.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Maximum URL length is 2040.")
    .customSanitizer(utils.addProtocol)
    .custom(async value => {
      if (!await isPublicDestination(value)) throw new Error();
      return true;
    })
    .withMessage("Local and private network URLs are not allowed.")
    .custom(value => utils.urlRegex.test(value) || /^(?!https?|ftp)(\w+:|\/\/)/.test(value))
    .withMessage("URL is not valid.")
    .custom(value => utils.removeWww(URL.parse(value).host) !== env.DEFAULT_DOMAIN)
    .withMessage(`${env.DEFAULT_DOMAIN} URLs are not allowed.`),
  body("password")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkUser)
    .withMessage("Only users can use this field.")
    .isString()
    .isLength({ min: 3, max: 64 })
    .withMessage("Password length must be between 3 and 64."),
  body("customurl")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkUser)
    .withMessage("Only users can use this field.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 64 })
    .withMessage("Custom URL length must be between 1 and 64.")
    .custom(value => utils.customAddressRegex.test(value) || utils.customAlphabetRegex.test(value))
    .withMessage("Custom URL is not valid.")
		.custom(value => !utils.preservedURLs.includes(value.toLowerCase()))
    .withMessage("You can't use this custom URL."),
  body("reuse")
    .optional({ nullable: true })
    .custom(checkUser)
    .withMessage("Only users can use this field.")
    .isBoolean()
    .withMessage("Reuse must be boolean."),
  body("description")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkUser)
    .withMessage("Only users can use this field.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Description length must be between 1 and 2040."),
  body("expire_in")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .custom(value => {
      try {
        return !!ms(value);
      } catch {
        return false;
      }
    })
    .withMessage("Expire format is invalid. Valid examples: 1m, 8h, 42 days.")
    .customSanitizer(ms)
    .custom(value => value >= ms("1m"))
    .withMessage("Expire time should be more than 1 minute.")
    .customSanitizer(value => utils.dateToUTC(addMilliseconds(new Date(), value))),
	body("payment_format").optional().isString().isLength({ min: 1, max: 32 }).withMessage("Invalid payment QR format."),
  body("use_gateway")
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean()
    .withMessage("Use gateway must be boolean."),
	body("include_player")
		.optional({ nullable: true, checkFalsy: true })
		.customSanitizer(sanitizeCheckbox)
		.isBoolean()
		.withMessage("Include player must be boolean.")
		.custom((value, { req }) => !isChecked(value) || utils.hasProAccess(req.user))
		.withMessage("Media player is available with Pro."),
  body("fintag_ican_xcb")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkPro)
    .withMessage("FinTag is available with Pro.")
    .isString()
    .trim()
    .custom(value => ICAN.isValid(value, "main"))
    .withMessage("ICAN XCB address is not valid."),
  body("fintag_defi_fee")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkPro)
    .withMessage("FinTag is available with Pro.")
    .customSanitizer(value => String(value).trim())
    .custom(isValidFee)
    .withMessage("DeFi fee must be between 0 and 100 with up to two decimals.")
    .customSanitizer(sanitizeFee),
  body("domain")
    .optional({ nullable: true, checkFalsy: true })
    .customSanitizer(value => value === env.DEFAULT_DOMAIN ? null : value)
    .isString()
    .withMessage("Domain should be string.")
    .customSanitizer(value => value.toLowerCase())
    .custom(async (address, { req }) => {
      // Allow additional domains for all users (including anonymous)
      const additionalDomains = utils.getAdditionalDomains();
      const isAdditionalDomain = additionalDomains.includes(address);

      if (isAdditionalDomain) {
        const isGenericDomain = utils.getGenericAdditionalDomains().includes(address);
        if (!isGenericDomain && !utils.hasProAccess(req.user)) {
          return Promise.reject();
        }

		const protocol = utils.getAdditionalDomainProtocol(address);
        if (protocol && !startsWithProtocol(req.body.target, protocol)) {
          return Promise.reject();
        }

        // For additional domains, create a virtual domain object
        req.body.fetched_domain = {
          id: `env-${address}`,
          address: address,
          homepage: `https://${address}`,
          banned: false,
          user_id: null
        };
        return true;
      }

      // For database domains, require authentication
      if (!req.user) {
        return Promise.reject();
      }

      // Check user-owned domains in database
      const domain = await query.domain.find({
        address,
        user_id: req.user.id
      });

      if (domain) {
        req.body.fetched_domain = domain;
        return true;
      }

      return Promise.reject();
    })
    .withMessage("You can't use this domain."),
  body("domain_name")
    .optional({ nullable: true, checkFalsy: true })
    .custom((value, { req }) => {
      // Users cannot set domain_name directly - it's system-controlled
      if (value) {
        return Promise.reject();
      }
      return true;
    })
    .withMessage("You cannot set domain_name directly."),
  body("domain_id")
    .optional({ nullable: true, checkFalsy: true })
    .custom(async (value, { req }) => {
      // Only authenticated users can set domain_id
      if (!req.user) {
        return Promise.reject();
      }

      // If domain_id is provided, ensure it belongs to the user
      if (value) {
        const domain = await query.domain.find({ id: value });
        if (!domain || domain.user_id !== req.user.id) {
          return Promise.reject();
        }
      }

      return true;
    })
    .withMessage("You can only use your own domains.")
];

const editLink = [
  ...editDiscoveryFields,
  body("target")
    .optional({ checkFalsy: true, nullable: true })
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Maximum URL length is 2040.")
    .customSanitizer(utils.addProtocol)
    .custom(async value => {
      if (!await isPublicDestination(value)) throw new Error();
      return true;
    })
    .withMessage("Local and private network URLs are not allowed.")
    .custom(value => utils.urlRegex.test(value) || /^(?!https?|ftp)(\w+:|\/\/)/.test(value))
    .withMessage("URL is not valid.")
    .custom(value => utils.removeWww(URL.parse(value).host) !== env.DEFAULT_DOMAIN)
    .withMessage(`${env.DEFAULT_DOMAIN} URLs are not allowed.`),
  body("password")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .isLength({ min: 3, max: 64 })
    .withMessage("Password length must be between 3 and 64."),
  body("address")
    .optional({ checkFalsy: true, nullable: true })
    .isString()
    .trim()
    .isLength({ min: 1, max: 64 })
    .withMessage("Custom URL length must be between 1 and 64.")
    .custom(value => utils.customAddressRegex.test(value) || utils.customAlphabetRegex.test(value))
    .withMessage("Custom URL is not valid")
		.custom(value => !utils.preservedURLs.includes(value.toLowerCase()))
    .withMessage("You can't use this custom URL."),
  body("expire_in")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .custom(value => {
      try {
        return !!ms(value);
      } catch {
        return false;
      }
    })
    .withMessage("Expire format is invalid. Valid examples: 1m, 8h, 42 days.")
    .customSanitizer(ms)
    .custom(value => value >= ms("1m"))
    .withMessage("Expire time should be more than 1 minute.")
    .customSanitizer(value => utils.dateToUTC(addMilliseconds(new Date(), value))),
	body("payment_format").optional().isString().isLength({ min: 1, max: 32 }).withMessage("Invalid payment QR format."),
  body("use_gateway")
    .optional({ nullable: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean()
    .withMessage("Use gateway must be boolean."),
	body("include_player")
		.optional({ nullable: true })
		.customSanitizer(sanitizeCheckbox)
		.isBoolean()
		.withMessage("Include player must be boolean.")
		.custom((value, { req }) => !isChecked(value) || utils.hasProAccess(req.user))
		.withMessage("Media player is available with Pro."),
  body("fintag_ican_xcb")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkPro)
    .withMessage("FinTag is available with Pro.")
    .isString()
    .trim()
    .custom(value => ICAN.isValid(value, "main"))
    .withMessage("ICAN XCB address is not valid."),
  body("fintag_defi_fee")
    .optional({ nullable: true, checkFalsy: true })
    .custom(checkPro)
    .withMessage("FinTag is available with Pro.")
    .customSanitizer(value => String(value).trim())
    .custom(isValidFee)
    .withMessage("DeFi fee must be between 0 and 100 with up to two decimals.")
    .customSanitizer(sanitizeFee),
  body("description")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .isLength({ min: 0, max: 2040 })
    .withMessage("Description length must be between 0 and 2040."),
  param("id", "ID is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isLength({ min: 36, max: 36 })
];

const favoriteLink = [
	body("favorite", "Favorite state is required.")
		.exists({ checkNull: true })
		.isBoolean()
		.toBoolean(),
	param("id", "ID is invalid.")
		.exists({ checkFalsy: true, checkNull: true })
		.isLength({ min: 36, max: 36 })
];

const redirectProtected = [
  body("password", "Password is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isString()
    .isLength({ min: 3, max: 64 })
    .withMessage("Password length must be between 3 and 64."),
  param("id", "ID is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isLength({ min: 36, max: 36 })
];

const lookupLink = [
  param("address", "Short address is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isString()
    .isLength({ min: 1, max: 64 })
    .custom(value => utils.customAddressRegex.test(value) || utils.customAlphabetRegex.test(value))
    .withMessage("Short address is invalid."),
  queryValidator("domain")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .isLength({ min: 3, max: 253 })
    .withMessage("Domain is invalid.")
];

const lookupProtected = [
  ...lookupLink,
  body("password", "Password is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isString()
    .isLength({ min: 3, max: 64 })
    .withMessage("Password length must be between 3 and 64.")
];

const addDomain = [
  body("address", "Domain is not valid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isLength({ min: 3, max: 64 })
    .withMessage("Domain length must be between 3 and 64.")
    .trim()
    .customSanitizer(utils.addProtocol)
    .custom(value => utils.urlRegex.test(value))
    .customSanitizer(value => {
      const parsed = URL.parse(value);
      return utils.removeWww(parsed.hostname || parsed.href);
    })
    .custom(value => value !== env.DEFAULT_DOMAIN)
    .withMessage("You can't use the default domain.")
    .custom(async value => {
      const domain = await query.domain.find({ address: value });
      if (domain?.user_id || domain?.banned) return Promise.reject();
    })
    .withMessage("You can't add this domain."),
  body("homepage")
    .optional({ checkFalsy: true, nullable: true })
    .customSanitizer(utils.addProtocol)
    .custom(value => utils.urlRegex.test(value) || /^(?!https?|ftp)(\w+:|\/\/)/.test(value))
    .withMessage("Homepage is not valid.")
];

const addDomainToCloudflare = [
  param("id", "ID is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isLength({ min: 36, max: 36 })
];

const addDomainAdmin = [
  body("address", "Domain is not valid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isLength({ min: 3, max: 64 })
    .withMessage("Domain length must be between 3 and 64.")
    .trim()
    .customSanitizer(utils.addProtocol)
    .custom(value => utils.urlRegex.test(value))
    .customSanitizer(value => {
      const parsed = URL.parse(value);
      return utils.removeWww(parsed.hostname || parsed.href);
    })
    .custom(value => value !== env.DEFAULT_DOMAIN)
    .withMessage("You can't add the default domain.")
    .custom(async value => {
      const domain = await query.domain.find({ address: value });
      if (domain) return Promise.reject();
    })
    .withMessage("Domain already exists."),
  body("homepage")
    .optional({ checkFalsy: true, nullable: true })
    .customSanitizer(utils.addProtocol)
    .custom(value => utils.urlRegex.test(value) || /^(?!https?|ftp)(\w+:|\/\/)/.test(value))
    .withMessage("Homepage is not valid."),
  body("banned")
    .optional({ nullable: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
]

const removeDomain = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isLength({ min: 36, max: 36 })
];

const removeDomainAdmin = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isNumeric(),
  queryValidator("links")
    .optional({ nullable: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
];

const deleteLink = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isLength({ min: 36, max: 36 })
];

const reportLink = [
  body("link")
    .exists({ checkFalsy: true, checkNull: true })
    .withMessage("Link is required.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Link must be between 1 and 2040 characters."),
  body("abuse_subject")
    .exists({ checkFalsy: true, checkNull: true })
    .withMessage("Abuse subject is required.")
    .isIn(ABUSE_SUBJECTS)
    .withMessage("Select a valid abuse subject.")
];

const refundRequest = [
  body("link")
    .exists({ checkFalsy: true, checkNull: true })
    .withMessage("Link is required.")
    .isString()
    .trim()
    .isLength({ min: 1, max: 2040 })
    .withMessage("Link must be between 1 and 2040 characters."),
  body("description")
    .exists({ checkFalsy: true, checkNull: true })
    .withMessage("Description is required.")
    .isString()
    .trim()
    .isLength({ min: 10, max: 5000 })
    .withMessage("Description must be between 10 and 5000 characters."),
  body("transaction_id")
    .optional({ nullable: true, checkFalsy: true })
    .isString()
    .trim()
    .isLength({ min: 1, max: 255 })
    .withMessage("Transaction ID must not exceed 255 characters.")
];

const banLink = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isLength({ min: 36, max: 36 }),
  body("host", '"host" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("user", '"user" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("userLinks", '"userLinks" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("domain", '"domain" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean()
];

const banUser = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isNumeric(),
  body("links", '"links" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("domains", '"domains" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean()
];

const banDomain = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isNumeric(),
  body("links", '"links" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("domains", '"domains" should be a boolean.')
    .optional({
      nullable: true
    })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean()
];

const createUser = [
  body("email", "Email is not valid.")
    .exists({ checkFalsy: true, checkNull: true })
    .trim()
    .isLength({ min: 1, max: 255 })
    .withMessage("Email length must be max 255.")
    .isEmail()
    .custom(async (value, { req }) => {
      const user = await query.user.find({ email: value });
      if (user) 
        return Promise.reject();
    })
    .withMessage("User already exists."),
  body("role", "Role is not valid.")
    .optional({ nullable: true, checkFalsy: true })
    .trim()
    .isIn([ROLES.USER, ROLES.ADMIN]),
  body("verified")
    .optional({ nullable: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
  body("banned")
    .optional({ nullable: true })
    .customSanitizer(sanitizeCheckbox)
    .isBoolean(),
];

const getStats = [
  param("id", "ID is invalid.")
    .exists({
      checkFalsy: true,
      checkNull: true
    })
    .isLength({ min: 36, max: 36 })
];

const deleteUserByAdmin = [
  param("id", "ID is invalid.")
    .exists({ checkFalsy: true, checkNull: true })
    .isNumeric()
];

async function bannedDomain(domain) {
  const isBanned = await query.domain.find({
    address: domain,
    banned: true
  });

  if (isBanned) {
    throw new utils.CustomError("Domain is banned.", 400);
  }
};

async function bannedHost(domain) {
  let isBanned;

  try {
    const dnsRes = await dnsLookup(domain);

    if (!dnsRes || !dnsRes.address) return;

    isBanned = await query.host.find({
      address: dnsRes.address,
      banned: true
    });
  } catch (error) {
    isBanned = null;
  }

  if (isBanned) {
    throw new utils.CustomError("URL is containing malware/scam.", 400);
  }
};

module.exports = {
  addDomain,
  addDomainToCloudflare,
  addDomainAdmin,
  banDomain,
  banLink,
  banUser,
  bannedDomain,
  bannedHost,
  createLink,
  createUser,
  deleteLink,
  deleteUserByAdmin,
  editLink,
  favoriteLink,
  getStats,
  lookupLink,
  lookupProtected,
  redirectProtected,
  removeDomain,
  removeDomainAdmin,
  reportLink,
  refundRequest,
}
