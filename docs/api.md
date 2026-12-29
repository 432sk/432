# 432 API

API reference for [432.sk](https://432.sk) and self-hosted 432 deployments.

## Base URL

```text
https://432.sk/api/v2
```

For self-hosted deployments, replace `https://432.sk` with your own app origin.

## Postman

Import [docs/postman/432-api.postman_collection.json](postman/432-api.postman_collection.json) into Postman.

Set these collection variables before sending authenticated requests:

| Variable | Description |
| -------- | ----------- |
| `app_origin` | Portal origin, for example `https://432.sk` |
| `api_base` | API base URL, normally `{{app_origin}}/api/v2` |
| `api_key` | API key generated in Settings -> API |
| `link_id` | Link UUID returned by create/list endpoints |
| `domain_id` | Domain UUID returned by domain endpoints |
| `short_address` | Public short address for `/{short-address}+` lookup |
| `link_password` | Password for a protected link |
| `directory_category_slug` | Directory category slug returned by `GET /directory` |

## Versioning

The stable API base path is `/api/v2`.

The app currently also mounts the same API router at `/api` for compatibility with older clients. New integrations should use `/api/v2`; `/api` should be treated as a compatibility alias and not as the canonical version path.

Backward-compatible additions can be added to `/api/v2`, such as new optional request fields or new response fields. Breaking changes should use a new versioned path.

## Public discovery

`GET /latest` returns up to the latest 100 eligible Fresh links, 20 per page.

`GET /directory` returns all active directory categories, their stable URL slugs, eligible link counts,
and their available `topics` (subcategories).

`GET /directory/:category-slug` returns links in a category ordered by visit count, 20 per page.

Latest and category link lists accept these query parameters:

| Name | Values | Description |
| ---- | ------ | ----------- |
| `page` | positive integer | Results page |
| `type` | `all`, `web`, `ipfs`, `payto`, `magnet` | Link type |
| `paid` | `0`, `1`, `false`, `true` | Use `0`/`false` for non-paid links only; `1`/`true` includes both |
| `by` | `popular`, `latest` | Directory category sort order; defaults to `popular`. Fresh is always latest. |
| `topics` | comma-separated slugs | Category topics, for example `topics=fiction,history` |
| `adult` | deprecated | Ignored. Adult Videos and Images topics follow the authenticated account's profile preference. |

Discovery responses include a `choices` object containing the accepted values. The Directory
index exposes all category slugs and topic slugs in `choices`, while each category object also
includes every available topic as an `id`, `name`, and `slug`; authenticated requests may
include restricted adult topics. Password-protected links are never returned.
Paid-link destinations are withheld until payment.

Example:

```sh
curl "https://432.sk/api/v2/directory/books?topics=fiction,history&by=popular"
```

Adult topics are controlled by the authenticated account's `adult_content_enabled` profile
preference; the legacy `adult` query parameter does not override that preference. This preference
also controls whether Adult-tagged links may appear in the authenticated account's Fresh response.

## Authentication

Authenticated endpoints require an API key in the `X-API-KEY` header:

```sh
curl https://432.sk/api/v2/users \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

API keys are created in **Settings → API**. The secret is shown only once when it is generated or regenerated.
New API keys are prefixed with `432pk-`.

Free accounts can have 1 API key. Pro and admin accounts can have up to 20 API keys.

## Errors

Errors use JSON where possible:

```json
{
  "error": "An error occurred."
}
```

Common statuses:

| Status | Meaning |
| ------ | ------- |
| `400` | Invalid input |
| `401` | Missing or invalid API key |
| `403` | Feature requires Pro or admin access |
| `404` | Resource was not found |
| `429` | Too Many Requests — rate limit exceeded |
| `500` | Server error |

## Health

### `GET /health`

Returns `OK` when the API server is running.

```sh
curl https://432.sk/api/v2/health
```

## Links

### `GET /links`

Returns links owned by the authenticated user.

Query parameters:

| Name | Type | Description |
| ---- | ---- | ----------- |
| `limit` | number | Number of rows to return |
| `skip` | number | Number of rows to skip |
| `favorites` | boolean | Pro only: return favourite links only |
| `protocol` | string | Filter by `web`, `payto`, `ipfs`, or `magnet` target prefix |
| `sort` | string | Sort by `target`, `created_at`, `short_link`, `views`, or Pro-only `favorite` |
| `direction` | string | Sort direction: `asc` or `desc`; required with `sort` |
| `all` | boolean | Admin only: return all links |

Example:

```sh
curl "https://432.sk/api/v2/links?limit=20&skip=0" \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

### `POST /links`

Creates a short link.

Request body:

| Name | Type | Required | Description |
| ---- | ---- | -------- | ----------- |
| `target` | string | yes | Destination URL. Supports `http(s)://`, `payto://`, `ipfs://`, `magnet:`, and Tor `.onion` URLs. |
| `description` | string | authenticated | Link description shown in the dashboard |
| `expire_in` | string | Pro | Expiration such as `2 minutes`, `4 hours`, or `30 days`. Free-account links receive the configured free-link deletion date automatically. |
| `password` | string | Pro | Password protection |
| `customurl` | string | Pro | Custom short address |
| `domain` | string | no | Short-link domain. Custom domains and special PayTo/IPFS domains require Pro. |
| `reuse` | boolean | no | Reuse an existing link when possible |
| `use_gateway` | boolean | Pro | Redirect PayTo/IPFS links through the configured gateway |
| `payment_format` | string | Pro | PayTo gateway QR format; defaults to `payto`. Available formats depend on the target (`epc`, `khqr`, etc.). |
| `include_player` | boolean | Pro | Show a lazy WebTorrent media player for a magnet link |
| `fintag_ican_xcb` | string | Pro | FinTag XCB ICAN address |
| `fintag_defi_fee` | string | Pro | FinTag fee percentage, `0` to `100` with up to two decimals |
| `fresh` | boolean | authenticated | Include the link in Fresh links. Free-account links are always included; Pro users can set this to `false`. |
| `directory_category_id` | integer | Pro | List the link in this directory category. Obtain IDs from `GET /directory`. Omit or set to `null` for no listing. |
| `directory_subcategory_ids` | integer array | Pro | Topic IDs belonging to the selected directory category. Obtain all choices from `GET /directory`. |
| `paid` | boolean | Pro | Require payment before revealing the destination. Paid links cannot be password protected. |
| `payment_core_id` | string | required when paid | Valid mainnet Core ID that receives the paid-link payment |
| `payment_amount` | number | required when paid | Price in USDX, from `0.01` to the configured `PAID_LINK_MAX_AMOUNT` (`10.00` by default), with up to two decimal places |

Example:

```sh
curl https://432.sk/api/v2/links \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "target": "https://example.com",
    "description": "Public description for this paid link",
    "fresh": true,
    "directory_category_id": 1,
    "paid": true,
    "payment_core_id": "CB7147879011EA207DF5B35A24CA6F0859DCFB145999",
    "payment_amount": 2.5
  }'
```

Response fields include:

| Name | Type | Description |
| ---- | ---- | ----------- |
| `id` | string | Link UUID |
| `address` | string | Short address |
| `link` | string | Short link without protocol |
| `target` | string | Destination |
| `description` | string | Description |
| `favorite` | boolean | Whether the link is a Pro favourite |
| `password` | boolean | Whether password protection is enabled |
| `visit_count` | number | Total visits |
| `created_at` | string | Creation timestamp |
| `updated_at` | string | Last update timestamp |

### `PATCH /links/{id}`

Updates a link.

Path parameters:

| Name | Type | Description |
| ---- | ---- | ----------- |
| `id` | string | Link UUID |

Request body:

| Name | Type | Required | Description |
| ---- | ---- | -------- | ----------- |
| `target` | string | yes | Destination URL |
| `address` | string | Pro | Short address |
| `description` | string | no | Description |
| `expire_in` | string | Pro | Custom expiration |
| `password` | string | Pro | Password protection |
| `use_gateway` | boolean | Pro | Gateway behavior for PayTo/IPFS links |
| `payment_format` | string | Pro | Change the saved PayTo gateway QR format. Omitted values preserve the choice when compatible with the target; otherwise reset to `payto`. |
| `include_player` | boolean | Pro | Show a lazy WebTorrent media player for a magnet link |
| `fintag_ican_xcb` | string | Pro | FinTag XCB ICAN address |
| `fintag_defi_fee` | string | Pro | FinTag fee percentage |
| `directory_category_id` | integer or null | Pro | Change the directory listing or use `null` to remove it |
| `directory_subcategory_ids` | integer array | Pro | Replace the selected directory topics with topic IDs returned by `GET /directory` |
| `paid` | boolean | Pro | Enable or disable payment protection |
| `payment_core_id` | string | required when paid | Valid mainnet payment recipient Core ID |
| `payment_amount` | number | required when paid | USDX price from `0.01` to the configured `PAID_LINK_MAX_AMOUNT` (`10.00` by default), with up to two decimal places |

Example:

```sh
curl -X PATCH https://432.sk/api/v2/links/LINK_UUID \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "target": "https://example.com/new",
    "address": "example",
    "description": "Updated public description",
    "directory_category_id": 1,
    "paid": true,
    "payment_core_id": "CB7147879011EA207DF5B35A24CA6F0859DCFB145999",
    "payment_amount": 3.0
  }'
```

### `DELETE /links/{id}`

Deletes a link.

```sh
curl -X DELETE https://432.sk/api/v2/links/LINK_UUID \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

### `PATCH /links/{id}/favorite`

Adds or removes an owned link from Pro favourites.

Request body:

| Name | Type | Required | Description |
| ---- | ---- | -------- | ----------- |
| `favorite` | boolean | yes | `true` to add the favourite, `false` to remove it |

```sh
curl -X PATCH https://432.sk/api/v2/links/LINK_UUID/favorite \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"favorite":true}'
```

### `GET /links/{id}/stats`

Returns link statistics. Statistics are a Pro feature.

```sh
curl https://432.sk/api/v2/links/LINK_UUID/stats \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

Stats include views by browser, operating system, country, referrer, and QR-vs-normal visit
totals. Paid links also include verified payment counts and merchant earnings for the last day,
week, month, and year. Each period contains `payments`, `earnings`, `paymentTotal`,
`earningsTotal`, and `earningsFormatted`; `allTime` contains the corresponding totals.

### `GET /links/lookup/{short-address}`

Returns the destination for a non-protected short link by short address.

Query parameters:

| Name | Type | Description |
| ---- | ---- | ----------- |
| `domain` | string | Optional short-link domain. Defaults to the app default domain. |

```sh
curl "https://432.sk/api/v2/links/lookup/example"
```

Password-protected links return `401`. Paid links return `402`. Open the short URL in a browser to pay in USDX through CorePort.

### `POST /links/lookup/{short-address}/protected`

Returns the destination for a password-protected short link by short address.

```sh
curl https://432.sk/api/v2/links/lookup/example/protected \
  -H "Content-Type: application/json" \
  -d '{
    "password": "link-password"
  }'
```

## Domains

Custom domains are a Pro feature.

Pro accounts can add up to 30 custom domains.

### `POST /domains`

Adds a custom domain to the authenticated account.

Request body:

| Name | Type | Required | Description |
| ---- | ---- | -------- | ----------- |
| `address` | string | yes | Domain name, for example `links.example.com` |
| `homepage` | string | no | URL used when visiting the custom domain root |

Example:

```sh
curl https://432.sk/api/v2/domains \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "address": "links.example.com",
    "homepage": "https://example.com"
  }'
```

### `DELETE /domains/{id}`

Removes a custom domain from the authenticated account.

```sh
curl -X DELETE https://432.sk/api/v2/domains/DOMAIN_UUID \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

## Refund requests

### `GET /refunds/lookup`

Checks that a shortened link identifies an eligible paid link with a reachable seller account
before a refund request is submitted. Authentication is required. Pass the shortened link or short
address in the `link` query parameter.

### `POST /refunds`

Sends a refund request for a paid link to the seller's account email address. Authentication is
required. The requester's account email is used as the reply-to address.

| Name | Type | Required | Description |
| ---- | ---- | -------- | ----------- |
| `link` | string | yes | Complete shortened link or short address |
| `description` | string | yes | Reason for the request, from 10 to 5000 characters |
| `transaction_id` | string | no | CorePort transaction ID, when available |

```sh
curl https://432.sk/api/v2/refunds \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "link": "https://432.sk/example",
    "description": "The destination did not provide the described content.",
    "transaction_id": "COREPORT_TRANSACTION_ID"
  }'
```

### `GET /refunds/admin`

Returns the refund-request delivery history for administrators. Accepts `limit`, `skip`, and a
general `search` filter covering links, requester and seller emails, descriptions, transaction IDs,
and delivery status. Use `status` to limit results to `pending`, `sent`, or `failed`.

### `GET /refunds/admin/{id}`

Returns the complete details of one refund request. Administrator access is required.

## Users

### `GET /users`

Returns the authenticated user's account, API limits, available Pro features, and custom domain data.

Only administrators can grant or suspend Pro manually. The account API reports membership status.
Verified CorePort payments activate or extend a subscription automatically.

```sh
curl https://432.sk/api/v2/users \
  -H "X-API-KEY: 432pk-YOUR_API_KEY"
```

Response fields include:

| Name | Type | Description |
| ---- | ---- | ----------- |
| `email` | string | Account email |
| `admin` | boolean | Whether the account is an administrator |
| `pro` | boolean | Whether Pro access is currently active. Admins are treated as Pro. |
| `pro_status` | string | Stored Pro status |
| `pro_expires_at` | string or null | Current Pro access expiration, when present |
| `api_key_limit` | number | Maximum API keys allowed for the account |
| `adult_content_enabled` | boolean | Whether Adult topics and links are visible in the account's normal user-facing areas |
| `features` | object | Pro feature availability for this API key's account |
| `domains` | array | Account custom domains |

Feature flags:

| Name | Description |
| ---- | ----------- |
| `custom_addresses` | Can create or edit custom short addresses |
| `custom_domains` | Can add custom domains |
| `password_protection` | Can create or edit password-protected links |
| `stats` | Can access link statistics |
| `expiration` | Can set custom expiration |
| `gateways` | Can use PayTo/IPFS gateways |
| `fintag` | Can set FinTag metadata |

If a non-Pro account sends a Pro-only field, the API returns `403`.

### `POST /users/preferences/adult`

Enables or disables Adult topic visibility for the authenticated account. Send
`adult_content_enabled` as a boolean. Enabling it confirms the account holder meets the applicable
age and location requirements described in the Terms of Service.

```sh
curl https://432.sk/api/v2/users/preferences/adult \
  -H "X-API-KEY: 432pk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"adult_content_enabled":true}'
```

## QR Codes

Every short link also has a QR page:

```text
https://432.sk/{short-address}/qr
```

If the link is password protected, the QR page asks for the password before showing the QR code.

## Protected Links

Password-protected links do not expose the destination until the password is supplied.

For non-protected public short links, append `+` to the short address to get the original destination:

```sh
curl https://432.sk/example+
```

Password-protected and unpaid destinations remain hidden.

## Admin payments

### `GET /payments/admin`

Returns the verified paid-link payment history. This endpoint requires an administrator API key.
Results are ordered from newest to oldest and include the user, short link, destination, merchant
Core ID, net amount credited to the merchant in USDX, and CorePort transaction ID.

| Query | Description |
| ---- | ----------- |
| `limit` | Results per page, up to 50 |
| `skip` | Number of results to skip |
| `user` | Partial account email or exact numeric user ID |
| `link` | Partial short address, short domain, destination, or description |
| `core_id` | Partial merchant Core ID; spaces are ignored |

```sh
curl "https://432.sk/api/v2/payments/admin?limit=20&skip=0&core_id=CB71" \
  -H "X-API-KEY: 432pk-ADMIN_API_KEY"
```

To unlock a protected link through the API, call:

```sh
curl https://432.sk/api/v2/links/LINK_UUID/protected \
  -H "Content-Type: application/json" \
  -d '{
    "password": "link-password"
  }'
```

Successful response:

```json
{
  "target": "https://example.com"
}
```

This endpoint is rate-limited when `ENABLE_RATE_LIMIT=true`. The same protected-link password limit also applies to Basic Auth unlock attempts on the short link itself. Without the correct password, the API returns an error and does not return the destination.

## Notes

- Free-account links are deleted after the configured free-link retention period unless a shorter expiration is set.
- Links created while Pro is active can be lifetime links.
- `DOMAINS_PAYTO`, `DOMAINS_IPFS`, and `DOMAINS_MAGNET` configure one or more comma-separated Pro domains for their respective protocols.
- A protocol domain is unavailable when its environment variable is empty or undefined.
- `ADDITIONAL_DOMAINS` configures optional comma-separated domains that anyone can use with any supported link type.
- `payto://` links can optionally redirect through the PayTo gateway.
- `ipfs://` links can optionally redirect through the IPFS gateway.

Payment QR formats can be detected with authenticated `GET /api/links/payment-formats?target=<encoded-payto-uri>` (Pro). The response is `{ "formats": ["payto", "epc"] }` for IBAN targets, or the national format supported by payto-rl. PayTo-only targets return `["payto"]`. This reports format capabilities; the PayTo portal validates payment data and generates the selected native QR payload. Native formats require `use_gateway: true` and a compatible PayTo target. The saved choice overrides an embedded `format` parameter on gateway redirects.
