<?php

declare(strict_types=1);

define('ABSPATH', __DIR__ . '/');
define('HOUR_IN_SECONDS', 3600);
define('EP_ROOT', 1);
define('EP_PAGES', 2);

$GLOBALS['keyrano_test_actions'] = [];
$GLOBALS['keyrano_test_filters'] = [];
$GLOBALS['keyrano_test_filter_callbacks'] = [];
$GLOBALS['keyrano_products'] = [];
$GLOBALS['keyrano_order'] = null;
$GLOBALS['keyrano_notices'] = [];
$GLOBALS['keyrano_nonce_fields'] = [];
$GLOBALS['keyrano_logged_in'] = true;
$GLOBALS['keyrano_current_user_id'] = 20;
$GLOBALS['keyrano_remote_requests'] = [];
$GLOBALS['keyrano_cart'] = null;
putenv('KEYRANO_STAGING_BRIDGE_URL=http://keycore-storefront:3000');
putenv('KEYRANO_STAGING_ORIGIN=https://staging.keyrano.de');
putenv('KEYRANO_STAGING_BRIDGE_SECRET=staging-wordpress-test-secret-at-least-32-bytes');

function add_action(string $name, mixed $callback, int $priority = 10): void { $GLOBALS['keyrano_test_actions'][] = $name; }
function remove_action(string $name, callable|array $callback, int $priority = 10): void { $GLOBALS['keyrano_removed_actions'][] = [$name, $callback, $priority]; }
function add_filter(string $name, mixed $callback, int $priority = 10, int $accepted_args = 1): void {
    $GLOBALS['keyrano_test_filters'][] = $name;
    $GLOBALS['keyrano_test_filter_callbacks'][$name] = compact('callback', 'priority', 'accepted_args');
}
function register_activation_hook(string $file, mixed $callback): void { $GLOBALS['keyrano_test_actions'][] = 'activation'; }
function sanitize_key(string $value): string { return trim(strtolower(preg_replace('/[^a-z0-9_-]/', '', $value) ?? '')); }
function sanitize_text_field(string $value): string { return trim(strip_tags($value)); }
function wp_kses_post(string $value): string { return strip_tags($value, '<p><strong><em>'); }
function wp_get_environment_type(): string { return $GLOBALS['keyrano_test_environment'] ?? 'staging'; }
function wp_doing_cron(): bool { return false; }
function wp_doing_ajax(): bool { return $GLOBALS['keyrano_test_ajax'] ?? false; }
function wp_send_json_error(mixed $value, int $status): void { $GLOBALS['keyrano_ajax_error'] = [$value, $status]; }
function status_header(int $status): void { $GLOBALS['keyrano_http_status'] = $status; }
function nocache_headers(): void { $GLOBALS['keyrano_nocache'] = true; }
function get_transient(string $name): false { return false; }
function set_transient(string $name, string $value, int $ttl): bool { return true; }
function __(string $value, string $domain): string { return $value; }
function _n(string $single, string $plural, int $count, string $domain): string { return 1 === $count ? $single : $plural; }
function plugins_url(string $path, string $file): string { return '/plugins/keycore-platform/' . $path; }
function wp_enqueue_style(string $handle, string $src, array $deps, string $version): void {}
function home_url(string $path = ''): string { return 'https://staging.keyrano.de' . $path; }
function wp_login_url(string $redirect = ''): string { return '/wp-login.php?redirect_to=' . rawurlencode($redirect); }
function current_user_can(string $capability): bool { return in_array($capability, $GLOBALS['keyrano_test_capabilities'] ?? [], true); }
function add_query_arg(string $key, string $value, string $url): string { return $url . (str_contains($url, '?') ? '&' : '?') . http_build_query([$key => $value]); }
function wp_strip_all_tags(string $text): string { return strip_tags(preg_replace('/<(script|style)\b[^>]*>.*?<\/\1>/is', '', $text) ?? ''); }
function wpautop(string $text): string { return '<p>' . str_replace("\n\n", '</p><p>', $text) . '</p>'; }
function admin_url(string $path = ''): string { return '/wp-admin/' . $path; }
function esc_url(string $value): string { return $value; }
function esc_html__(string $value, string $domain): string { return $value; }
function esc_attr__(string $value, string $domain): string { return $value; }
function esc_html(string $value): string { return htmlspecialchars($value, ENT_QUOTES); }
function esc_attr(string $value): string { return htmlspecialchars($value, ENT_QUOTES); }
function esc_html_e(string $value, string $domain): void { echo esc_html($value); }
function esc_attr_e(string $value, string $domain): void { echo esc_attr($value); }
function is_admin(): bool { return $GLOBALS['keyrano_layout_admin'] ?? false; }
function is_shop(): bool { return $GLOBALS['keyrano_layout_shop'] ?? false; }
function is_search(): bool { return isset($GLOBALS['keyrano_layout_query']); }
function is_product_taxonomy(): bool { return isset($GLOBALS['keyrano_layout_term']); }
function is_account_page(): bool { return false; }
function is_cart(): bool { return $GLOBALS['keyrano_layout_cart'] ?? false; }
function is_checkout(): bool { return $GLOBALS['keyrano_layout_checkout'] ?? false; }
function is_product(): bool { return $GLOBALS['keyrano_layout_product'] ?? false; }
function is_wc_endpoint_url(): bool { return $GLOBALS['keyrano_layout_endpoint'] ?? false; }
function is_front_page(): bool { return $GLOBALS['keyrano_layout_shop'] ?? false; }
function is_paged(): bool { return false; }
function is_tax(string $taxonomy, int $id): bool { return $id === ($GLOBALS['keyrano_layout_active_term'] ?? 0); }
function get_terms(array $args): array {
    assert_true($args['hide_empty'] && $args['hierarchical'] && 'product_cat' === $args['taxonomy'], 'Navigation does not use a visible product category tree');
    return $GLOBALS['keyrano_layout_terms'] ?? [(object) ['term_id' => 6, 'name' => 'Spiele', 'slug' => 'games']];
}
function get_term_link(object $term): string { return '/product-category/' . $term->slug . '/'; }
function get_term_meta(int $term, string $key, bool $single): int { return 0; }
function term_exists(string $slug, string $taxonomy): array { return ['term_id' => '6']; }
function get_search_query(bool $escaped = true): string { return $GLOBALS['keyrano_layout_query']; }
function single_term_title(string $prefix, bool $display): string { return $GLOBALS['keyrano_layout_term']; }
function get_option(string $name): mixed
{
    return [
        'page_on_front' => 5,
        'show_on_front' => $GLOBALS['keyrano_layout_front'] ?? 'page',
        'site_logo' => $GLOBALS['keyrano_layout_logo'] ?? 0,
        'keyrano_coming_soon_enabled' => $GLOBALS['keyrano_test_coming_soon'] ?? '0',
    ][$name] ?? false;
}
function get_theme_mod(string $name): int { return 0; }
function language_attributes(): void { echo 'lang="de"'; }
function bloginfo(string $field): void { echo 'UTF-8'; }
function wp_head(): void {}
function wp_footer(): void {}
function wp_body_open(): void {}
function body_class(string $class): void { echo 'class="' . esc_attr($class) . '"'; }
function do_blocks(string $blocks): string { return '<footer>Service</footer>'; }
function wp_get_attachment_image(int $id, string $size, bool $icon, array $attributes): string
{
    return '<img src="/configured-logo.webp" class="' . esc_attr($attributes['class']) . '" alt="' . esc_attr($attributes['alt']) . '">';
}
function wc_get_page_id(string $page): int { return 5; }
function wc_get_page_permalink(string $page): string { return '/' . $page . '/'; }
function wc_get_cart_url(): string { return '/cart/'; }
function wc_get_account_endpoint_url(string $endpoint): string { return '/my-account/' . ('' === $endpoint || 'dashboard' === $endpoint ? '' : $endpoint . '/'); }
function wp_date(string $format, int $timestamp): string { return gmdate($format, $timestamp); }
function wp_nonce_field(string $action, string $name = '_wpnonce', bool $referer = true, bool $display = true): string {
    $GLOBALS['keyrano_nonce_fields'][] = compact('action', 'name', 'referer', 'display');
    $field = '<input type="hidden" name="' . esc_attr($name) . '" value="synthetic-nonce">';
    if ($display) { echo $field; }
    return $field;
}
function flush_rewrite_rules(): void {}
function add_rewrite_endpoint(string $name, int $places): void {}
function wc_print_notice(string $message, string $type): void {}
function is_user_logged_in(): bool { return $GLOBALS['keyrano_logged_in']; }
function get_current_user_id(): int { return $GLOBALS['keyrano_current_user_id']; }
function get_user_meta(int $user_id, string $key, bool $single = true): string { return '10000000-0000-4000-8000-000000000001'; }
function wc_get_order(int $order_id): mixed { return $GLOBALS['keyrano_order']; }
function get_query_var(string $name, int|string $default = 0): int|string
{
    return match ($name) {
        'order-received' => (int) ($GLOBALS['keyrano_order']?->get_id() ?? 0),
        'post_type' => $GLOBALS['keyrano_layout_post_type'] ?? '',
        default => $GLOBALS['keyrano_account_query'][$name] ?? $default,
    };
}
function wc_add_notice(string $message, string $type): void { $GLOBALS['keyrano_notices'][] = [$message, $type]; }
function wc_format_decimal(string $value, int $decimals): string { return number_format((float) str_replace(',', '.', $value), $decimals, '.', ''); }
function WC(): object { return (object) ['cart' => $GLOBALS['keyrano_cart']]; }
function wp_remote_request(string $url, array $arguments): array
{
    $GLOBALS['keyrano_remote_requests'][] = compact('url', 'arguments');
    $payload = str_ends_with($url, '/v1/checkout')
        ? [
            'orderId' => '20000000-0000-4000-8000-000000000099',
            'status' => 'CAPTURED',
        ]
        : [
            'code' => 'STAGING20',
            'discountAmountMinor' => '259',
            'finalAmountMinor' => '1040',
            'status' => 'APPLICABLE',
        ];
    if (str_ends_with($url, '/v1/storefront-status')) {
        $payload = ['status' => $GLOBALS['keyrano_storefront_state']];
    }
    if (str_ends_with($url, '/v1/kinguin-sandbox-preview')) {
        $payload = $GLOBALS['keyrano_preview_fixture'];
    }
    if (str_ends_with($url, '/v1/kinguin-sandbox-preview/menu')) {
        $payload = ['status' => 'OK', 'facets' => $GLOBALS['keyrano_preview_fixture']['facets'] ?? []];
    }
    if (str_contains($url, '/v1/kinguin-sandbox-preview/0123456789abcdef01234567')) {
        $payload = $GLOBALS['keyrano_detail_fixture'];
    }
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES);
    $timestamp = gmdate('c');
    $status = 200;
    $request_signature = (string) ($arguments['headers']['X-KeyRaNo-Signature'] ?? '');
    $secret = (string) getenv('KEYRANO_STAGING_BRIDGE_SECRET');
    $canonical = $timestamp . "\n" . $status . "\n" . $request_signature . "\n" . hash('sha256', (string) $body);
    $signature = rtrim(strtr(base64_encode(hash_hmac('sha256', $canonical, $secret, true)), '+/', '-_'), '=');
    return [
        'body' => $body,
        'headers' => [
            'x-keyrano-response-signature' => $signature,
            'x-keyrano-response-timestamp' => $timestamp,
        ],
        'response' => ['code' => $status],
    ];
}
function is_wp_error(mixed $value): bool { return false; }
function wp_remote_retrieve_response_code(array $response): int { return (int) $response['response']['code']; }
function wp_remote_retrieve_body(array $response): string { return (string) $response['body']; }
function wp_remote_retrieve_header(array $response, string $name): string { return (string) ($response['headers'][strtolower($name)] ?? ''); }

class WP_REST_Request
{
    public function __construct(private string $route) {}
    public function get_route(): string { return $this->route; }
}
class WP_REST_Server {}
class WP_Error
{
    public function __construct(public string $code, public string $message, public array $data) {}
}

class WC_Payment_Gateway
{
    public string $id = '';
    public string $method_title = '';
    public string $method_description = '';
    public string $title = '';
    public string $description = '';
    public string $enabled = 'no';
    public bool $has_fields = false;
    public array $supports = [];
    public function is_available(): bool { return 'yes' === $this->enabled; }
    public function get_return_url(mixed $order): string { return '/order-received/'; }
}

class WC_Order
{
    private array $meta = [];
    private array $items = [];
    public function __construct(
        private int $customer_id,
        private string $billing_email = '',
        private int $id = 0,
        private string $status = 'pending',
        private string $payment_method = ''
    ) {}
    public function get_id(): int { return $this->id; }
    public function get_customer_id(): int { return $this->customer_id; }
    public function get_billing_email(): string { return $this->billing_email; }
    public function get_status(): string { return $this->status; }
    public function get_payment_method(): string { return $this->payment_method; }
    public function get_meta(string $key, bool $single = true): string { return (string) ($this->meta[$key] ?? ''); }
    public function update_meta_data(string $key, string $value): void { $this->meta[$key] = $value; }
    public function set_items(string $type, array $items): void { $this->items[$type] = $items; }
    public function get_items(string $type): array { return $this->items[$type] ?? []; }
    public function get_total(): string { return '10.40'; }
    public function get_currency(): string { return 'EUR'; }
    public function get_date_created(): WC_DateTime { return new WC_DateTime('2026-09-15T10:00:00Z'); }
    public function get_order_key(): string { return 'wc_order_synthetic'; }
    public function save(): void {}
    public function payment_complete(string $transaction_id): void { $this->status = 'processing'; }
    public function update_status(string $status, string $note): void { $this->status = $status; }
}

class WC_DateTime extends DateTime {}

class WC_Order_Item_Product
{
    public function __construct(private WC_Product $product, private int $quantity = 1) {}
    public function get_quantity(): int { return $this->quantity; }
    public function get_product(): WC_Product { return $this->product; }
}

class WC_Order_Item_Coupon
{
    public function __construct(private string $code) {}
    public function get_code(): string { return $this->code; }
}

class WP_HTML_Tag_Processor
{
    private ?string $opening_tag = null;
    /** @var array<string, string> */
    private array $attributes = [];

    public function __construct(private string $html) {}

    /** @param array{class_name:string} $query */
    public function next_tag(array $query): bool
    {
        $class = preg_quote($query['class_name'], '/');
        if (1 !== preg_match('/<[^>]+class=["\'][^"\']*\\b' . $class . '\\b[^"\']*["\'][^>]*>/i', $this->html, $match)) {
            return false;
        }
        $this->opening_tag = $match[0];
        return true;
    }

    public function set_attribute(string $name, string $value): void
    {
        $this->attributes[$name] = $value;
    }

    public function get_updated_html(): string
    {
        if (null === $this->opening_tag) {
            return $this->html;
        }
        $attributes = '';
        foreach ($this->attributes as $name => $value) {
            $attributes .= ' ' . $name . '="' . htmlspecialchars($value, ENT_QUOTES) . '"';
        }
        $updated = substr($this->opening_tag, 0, -1) . $attributes . '>';
        return preg_replace('/' . preg_quote($this->opening_tag, '/') . '/', $updated, $this->html, 1) ?? $this->html;
    }
}

class WC_Product
{
    protected int $id = 0;
    protected array $data = [];
    protected array $meta = [];
    public function set_name(string $value): void { $this->data['name'] = $value; }
    public function set_sku(string $value): void { $this->data['sku'] = $value; }
    public function set_regular_price(string $value): void { $this->data['price'] = $value; }
    public function set_status(string $value): void { $this->data['status'] = $value; }
    public function set_catalog_visibility(string $value): void { $this->data['visibility'] = $value; }
    public function set_stock_status(string $value): void { $this->data['stock'] = $value; }
    public function set_virtual(bool $value): void { $this->data['virtual'] = $value; }
    public function set_description(string $value): void { $this->data['description'] = $value; }
    public function update_meta_data(string $key, string $value): void { $this->meta[$key] = $value; }
    public function get_meta(string $key, bool $single = true): string { return (string) ($this->meta[$key] ?? ''); }
    public function get_price(): string { return (string) ($this->data['price'] ?? ''); }
    public function get_category_ids(): array { return $this->data['categories'] ?? []; }
    public function set_category_ids(array $ids): void { $this->data['categories'] = $ids; }
    public function save(): int {
        if (0 === $this->id) { $this->id = count($GLOBALS['keyrano_products']) + 1; }
        $GLOBALS['keyrano_products'][$this->id] = $this;
        return $this->id;
    }
    public function state(): array { return ['data' => $this->data, 'meta' => $this->meta]; }
}
class WC_Product_Simple extends WC_Product {}

class WC_Cart
{
    /** @param array<int, array<string, mixed>> $items */
    public function __construct(private array $items) {}
    public function get_cart(): array { return $this->items; }
}

function wc_get_product_id_by_sku(string $sku): int {
    foreach ($GLOBALS['keyrano_products'] as $id => $product) {
        if (($product->state()['data']['sku'] ?? null) === $sku) return (int) $id;
    }
    return 0;
}
function wc_get_product(int $id): ?WC_Product { return $GLOBALS['keyrano_products'][$id] ?? null; }
function wc_get_products(array $query): array { return array_values($GLOBALS['keyrano_products']); }

require dirname(__DIR__) . '/keycore-platform.php';

use KeyRaNo\Storefront\Bridge;
use KeyRaNo\Storefront\Publisher;

final class FakeBridge implements Bridge
{
    public array $products;
    public function __construct() { $this->products = [fixture('safe-one'), fixture('safe-two')]; }
    public function catalog(): ?array { return ['products' => $this->products, 'status' => 'OK']; }
    public function checkout(?int $wp_user_id, ?string $customer_id, array $command): ?array { return null; }
    public function promotion_quote(string $code, string $product_reference, string $base_amount_minor): ?array { return null; }
    public function orders(int $wp_user_id, string $customer_id): ?array { return null; }
    public function order(int $wp_user_id, string $customer_id, string $order_id): ?array { return null; }
    public function invoice(int $wp_user_id, string $customer_id, string $order_id): ?array { return null; }
    public function reveal(int $wp_user_id, string $customer_id, string $order_id): ?array { return null; }
    public function claim(int $wp_user_id, string $customer_id, string $claim_code): ?array { return ['status' => 'CLAIMED']; }
    public function support_cases(int $wp_user_id, string $customer_id): ?array { return ['cases' => [], 'status' => 'OK']; }
    public function support_case(int $wp_user_id, string $customer_id, string $case_id): ?array { return null; }
    public function create_support_case(int $wp_user_id, string $customer_id, array $command): ?array { return ['status' => 'CREATED']; }
    public function reply_support_case(int $wp_user_id, string $customer_id, string $case_id, string $message): ?array { return ['status' => 'UPDATED']; }
}

function fixture(string $reference): array
{
    return [
        'activation' => 'Steam',
        'categorySlug' => 'games',
        'currency' => 'EUR',
        'description' => 'Safe staging description',
        'platform' => 'PC',
        'priceMinor' => 1299,
        'publicationStatus' => 'PUBLISHABLE',
        'publicReference' => $reference,
        'region' => 'Deutschland',
        'title' => 'Synthetic ' . $reference,
    ];
}

function assert_true(bool $condition, string $message): void
{
    if (! $condition) { fwrite(STDERR, $message . PHP_EOL); exit(1); }
}

$coming_soon = \KeyRaNo\Storefront\Coming_Soon::class;
$coming_soon_filter = $GLOBALS['keyrano_test_filter_callbacks']['rest_pre_dispatch'];
$rest_server = new WP_REST_Server();
$store_request = new WP_REST_Request('/wc/store/v1/checkout');
assert_true(! $coming_soon::enabled() && null === $coming_soon::guard_store_api(null, $rest_server, $store_request), 'Coming-soon is not opt-in');
assert_true(3 === $coming_soon_filter['accepted_args'] && 0 === $coming_soon_filter['priority'], 'Store API guard is not registered early');
assert_true('0' === $coming_soon::sanitize_enabled(['1']) && '1' === $coming_soon::sanitize_enabled('1'), 'Coming-soon option is not a strict switch');
$GLOBALS['keyrano_test_coming_soon'] = '1';
$error = $coming_soon::guard_store_api(null, $rest_server, $store_request);
assert_true($error instanceof WP_Error && 503 === $error->data['status'], 'Coming-soon did not block the public storefront API');
assert_true($coming_soon::guard_store_api(null, $rest_server, new WP_REST_Request('/wp/v2/pages')) instanceof WP_Error, 'Public page content is accessible during Coming-soon');
assert_true('existing' === $coming_soon::guard_store_api('existing', $rest_server, new WP_REST_Request('/wc/v3/orders')), 'Coming-soon interferes with authenticated integration routes');
$GLOBALS['keyrano_test_ajax'] = true;
$_REQUEST['action'] = 'woocommerce_checkout';
$coming_soon::guard_shop_ajax();
assert_true(503 === ($GLOBALS['keyrano_ajax_error'][1] ?? null), 'Direct WooCommerce AJAX checkout is not held');
unset($GLOBALS['keyrano_test_ajax'], $GLOBALS['keyrano_ajax_error'], $_REQUEST['action']);
$coming_soon::protect_early_shop_actions();
assert_true(in_array(['wp_loaded', ['WC_Form_Handler', 'checkout_action'], 20], $GLOBALS['keyrano_removed_actions'], true), 'Coming-soon did not prevent early WooCommerce checkout form processing');
$GLOBALS['keyrano_test_capabilities'] = ['read'];
assert_true(! $coming_soon::can_preview(), 'A regular customer can bypass Coming-soon');
$GLOBALS['keyrano_test_capabilities'] = [$coming_soon::PREVIEW_CAPABILITY];
assert_true($coming_soon::can_preview() && null === $coming_soon::guard_store_api(null, $rest_server, $store_request), 'Explicit developer preview is not allowed');
$GLOBALS['keyrano_test_capabilities'] = ['manage_options'];
assert_true($coming_soon::can_preview(), 'WordPress admins cannot access the shop preview');
$removed_forms = count($GLOBALS['keyrano_removed_actions']);
$coming_soon::protect_early_shop_actions();
assert_true($removed_forms === count($GLOBALS['keyrano_removed_actions']), 'Authorized preview disables normal WooCommerce actions');
unset($GLOBALS['keyrano_test_capabilities'], $GLOBALS['keyrano_test_coming_soon']);
ob_start();
require __DIR__ . '/../templates/storefront-coming-soon.php';
$coming_soon_html = (string) ob_get_clean();
assert_true(str_contains($coming_soon_html, '2026-12-24T00:00:00+01:00') && str_contains($coming_soon_html, '>24.12.2026</time>'), 'Launch date or Berlin time is wrong');
assert_true(str_contains($coming_soon_html, 'keyrano-coming-soon-logo.webp') && 4 === substr_count($coming_soon_html, 'data-countdown-value'), 'Coming-soon design is missing the logo or countdown');
assert_true(str_contains($coming_soon_html, 'Admin-Login') && str_contains($coming_soon_html, '/wp-login.php?redirect_to=https%3A%2F%2Fstaging.keyrano.de%2F'), 'Admin link does not use WordPress login and a fixed shop return URL');
assert_true(! str_contains($coming_soon_html, 'add-to-cart') && ! str_contains($coming_soon_html, 'http-equiv="refresh"'), 'Coming-soon template opens the shop or allows a purchase');

$header_filter = $GLOBALS['keyrano_test_filter_callbacks']['render_block_core/template-part']['callback'];
$title_filter = $GLOBALS['keyrano_test_filter_callbacks']['render_block_core/query-title']['callback'];
$header_block = ['attrs' => ['tagName' => 'header', 'slug' => 'header']];
$title_block = ['attrs' => ['type' => 'archive']];
assert_true('Footer' === $header_filter('Footer', ['attrs' => ['tagName' => 'footer']]), 'Storefront replaced the existing footer');
$GLOBALS['keyrano_layout_admin'] = true;
assert_true('Editor' === $header_filter('Editor', $header_block), 'Storefront replaced the editor header');
unset($GLOBALS['keyrano_layout_admin']);
$header_html = $header_filter('Kontakt AGB Impressum', $header_block);
assert_true(str_contains($header_html, 'keyrano-logo.png'), 'Storefront fallback logo is missing');
assert_true(str_contains($header_html, 'keyrano-product-menu') && str_contains($header_html, 'href="/product-category/games/" data-mega-root="6"'), 'Storefront product menu does not use catalog category links');
assert_true(str_contains($header_html, 'name="post_type" value="product"'), 'Native product search is missing from the header');
assert_true(str_contains($header_html, 'href="/cart/"') && str_contains($header_html, 'href="/myaccount/"'), 'Storefront customer links do not use WooCommerce');
assert_true(str_contains($header_html, 'href="https://staging.keyrano.de/#keyrano-katalog"'), 'Storefront catalog does not point to the configured front page');
assert_true(! preg_match('/Kontakt|AGB|Impressum/', $header_html), 'Footer links leaked into the header');
assert_true(! str_contains($header_html, 'keyrano_kinguin_preview='), 'Empty preview added a store category');
$GLOBALS['keyrano_layout_terms'] = [
    (object) ['term_id' => 6, 'name' => 'Spiele', 'slug' => 'games', 'parent' => 0],
    (object) ['term_id' => 7, 'name' => 'Plattformen', 'slug' => 'games-plattformen', 'parent' => 6],
    (object) ['term_id' => 8, 'name' => 'PC', 'slug' => 'games-plattformen-pc', 'parent' => 7],
    (object) ['term_id' => 9, 'name' => 'Steam', 'slug' => 'games-plattformen-pc-steam', 'parent' => 8],
];
$GLOBALS['keyrano_layout_active_term'] = 9;
$nested_menu = $header_filter('', $header_block);
assert_true(str_contains($nested_menu, 'data-mega-category="6" data-mega-initial="true"')
    && str_contains($nested_menu, 'data-mega-content="7" data-mega-initial="true"'), 'Active taxonomy ancestors did not select the correct menu panels');
assert_true(str_contains($nested_menu, 'class="keyrano-mega-tile" href="/product-category/games-plattformen-pc-steam/" aria-current="page"'),
    'Nested platform is not an accessible link to its WooCommerce archive');
unset($GLOBALS['keyrano_layout_terms'], $GLOBALS['keyrano_layout_active_term']);
$GLOBALS['keyrano_preview_fixture'] = [
    'status' => 'OK',
    'products' => [
        ['previewId' => '0123456789abcdef01234567', 'title' => 'Synthetic <script>alert(1)</script> EU', 'tags' => ['games', 'games-plattformen-pc-steam'], 'verification' => 'TITLE_HINT'],
        ['previewId' => '0123456789abcdef00000000', 'title' => 'Synthetic verified software', 'tags' => ['software'], 'verification' => 'VERIFIED'],
    ],
    'facets' => [
        ['slug' => 'games', 'label' => 'Spiele', 'group' => 'CATEGORY', 'count' => 1],
        ['slug' => 'games-plattformen-pc-steam', 'label' => 'PC / Steam', 'group' => 'PLATFORM', 'count' => 1],
        ['slug' => 'software', 'label' => 'Software', 'group' => 'CATEGORY', 'count' => 1],
    ],
    'thumbnails' => ['0123456789abcdef01234567' => 'https://cdns.kinguin.net/products/screenshot.png'],
    'imageAlternatives' => [
        '0123456789abcdef01234567' => ['https://unrelated.example/unsafe.png', 'https://cdns.kinguin.net/products/thumb.png'],
    ],
];
$normal_menu = $header_filter('', $header_block);
assert_true(str_contains($normal_menu, '?keyrano_kinguin_preview=games-plattformen-pc-steam'), 'Normal product menu does not link directly to the Kinguin platform');
assert_true(! str_contains($normal_menu, 'Kinguin-Vorschau') && ! str_contains($normal_menu, '?keyrano_kinguin_preview=all'), 'The importer is not a customer-facing category');
assert_true(str_contains($normal_menu, 'data-mega-category="6"') && str_contains($normal_menu, 'data-mega-branch="catalog-games-plattformen"'), 'Preview facets do not extend the native games category');
assert_true(str_contains($normal_menu, 'data-mega-content="catalog-games-plattformen"') && str_contains($normal_menu, '<span>Steam</span>'), 'Steam is not a concise tile in Platforms');
$more_facets = [
    ...$GLOBALS['keyrano_preview_fixture']['facets'],
    ['slug' => 'games-plattformen-konsolen-switch', 'label' => 'Konsolen / Nintendo Switch', 'group' => 'PLATFORM', 'count' => 11],
    ['slug' => 'games-plattformen-mobil-android', 'label' => 'Mobil / Android', 'group' => 'PLATFORM', 'count' => 1],
    ['slug' => 'games-genres-rpg', 'label' => 'Spiele / Genres / Rollenspiele', 'group' => 'CATEGORY', 'count' => 1],
    ['slug' => 'gutscheinkarten-prepaid-gaming-steam', 'label' => 'Gutscheinkarten / Gaming / Steam', 'group' => 'CATEGORY', 'count' => 13],
    ['slug' => 'unclassified', 'label' => 'Nicht zugeordnet', 'group' => 'CATEGORY', 'count' => 13],
];
$_GET['keyrano_kinguin_preview'] = 'games-plattformen-konsolen-switch';
$grouped = \KeyRaNo\Storefront\Storefront::header('', $header_block, $more_facets);
unset($_GET['keyrano_kinguin_preview']);
assert_true(str_contains($grouped, 'data-mega-initial="true"')
    && str_contains($grouped, 'games-plattformen-konsolen-switch" aria-current="page"'),
    'Selected Stage platform and its navigation path were not retained');
assert_true(strpos($grouped, '<span>Steam</span>') < strpos($grouped, '<span>Nintendo Switch</span>') && str_contains($grouped, '<span>Android</span>'),
    'PC, console and mobile links did not keep their presentation groups');
assert_true(str_contains($grouped, 'data-mega-category="catalog-gutscheinkarten-prepaid"')
    && str_contains($grouped, 'data-mega-branch="catalog-gutscheinkarten-prepaid-gaming"')
    && ! str_contains($grouped, 'keyrano_kinguin_preview=unclassified'), 'Gift cards or unclassified results were assigned to the wrong catalog group');
$GLOBALS['keyrano_layout_terms'] = [
    (object) ['term_id' => 6, 'name' => 'Games', 'slug' => 'games', 'parent' => 0],
    (object) ['term_id' => 7, 'name' => 'Plattformen', 'slug' => 'games-plattformen', 'parent' => 6],
    (object) ['term_id' => 8, 'name' => 'PC', 'slug' => 'games-plattformen-pc', 'parent' => 7],
    (object) ['term_id' => 9, 'name' => 'Steam', 'slug' => 'games-plattformen-pc-steam', 'parent' => 8],
];
$overlap = $header_filter('', $header_block);
unset($GLOBALS['keyrano_layout_terms']);
assert_true(str_contains($overlap, 'href="/product-category/games-plattformen-pc-steam/"')
    && ! str_contains($overlap, '?keyrano_kinguin_preview=games-plattformen-pc-steam'),
    'A staging result must not replace an existing WooCommerce platform archive');
$GLOBALS['keyrano_test_environment'] = 'production';
assert_true(! str_contains($header_filter('', $header_block), 'keyrano_kinguin_preview='), 'Staging supplier links leaked into the public menu');
assert_true(! str_contains(\KeyRaNo\Storefront\Storefront::header('', $header_block, $more_facets), 'keyrano_kinguin_preview='), 'Supplied preview facets were not ignored outside Staging');
unset($GLOBALS['keyrano_test_environment']);
$preview_bridge = new \KeyRaNo\Storefront\Bridge_Client();
$_GET['keyrano_kinguin_preview'] = 'all';
assert_true(\KeyRaNo\Storefront\Kinguin_Preview::requested(), 'Staging preview request is not recognized');
$preview_payload = $preview_bridge->kinguin_sandbox_preview();
unset($_GET['keyrano_kinguin_preview']);
$view = \KeyRaNo\Storefront\Kinguin_Preview::view($preview_payload, 'games-plattformen-pc-steam');
assert_true(200 === $view['status'] && 2 === $view['total'] && 1 === count($view['products']), 'Preview platform filter did not scope the results');
assert_true([
    'https://cdns.kinguin.net/products/screenshot.png',
    'https://cdns.kinguin.net/products/thumb.png',
] === $view['products'][0]['images'], 'List image alternatives were not restricted to the approved CDN');
ob_start();
require __DIR__ . '/../templates/kinguin-preview.php';
$preview_html = (string) ob_get_clean();
assert_true(str_contains($preview_html, '<h1 id="keyrano-preview-heading">Steam</h1>')
    && str_contains($preview_html, '<title>Steam | KeyRaNo</title>')
    && str_contains($preview_html, '<p class="keyrano-preview__count">1 Produkt</p>')
    && str_contains($preview_html, 'aria-label="Produkte filtern"'), 'Filtered results do not use the shop title and result count');
assert_true(! preg_match('/Kinguin Sandbox|Kinguin-Vorschau|Deutschland-Treffer/', $preview_html), 'Internal preview names leaked into the shop presentation');
assert_true(substr_count($preview_html, 'keyrano_kinguin_preview=games-plattformen-pc-steam') === 3, 'Platform is missing from Products menu, preview filters or product link');
assert_true(str_contains($preview_html, 'keyrano_kinguin_product=0123456789abcdef01234567') && str_contains($preview_html, 'src="https://cdns.kinguin.net/products/screenshot.png"'), 'Product is not clickable with the supplier image');
assert_true(str_contains($preview_html, 'data-keyrano-image-fallback=') && str_contains($preview_html, 'thumb.png') && ! str_contains($preview_html, 'unrelated.example'), 'Fallback metadata is missing or unsafe');
$list_view = \KeyRaNo\Storefront\Kinguin_Preview::view($preview_payload, 'all');
assert_true([] === $list_view['products'][1]['images'], 'A product without images did not retain the honest empty state');
assert_true(str_contains($preview_html, 'Nicht kaufbar') && str_contains($preview_html, 'EU-/Global-Titelhinweis'), 'Preview does not distinguish an unverified, non-purchasable entry');
assert_true(str_contains($preview_html, '&lt;script&gt;') && ! str_contains($preview_html, '<script>') && ! str_contains($preview_html, 'Synthetic verified software'), 'Preview rendered unescaped or out-of-filter data');
assert_true(! str_contains($preview_html, 'add-to-cart'), 'Preview contains a purchase control');
$view = $list_view;
ob_start();
require __DIR__ . '/../templates/kinguin-preview.php';
$all_products_html = (string) ob_get_clean();
assert_true(str_contains($all_products_html, '<h1 id="keyrano-preview-heading">Alle Produkte</h1>')
    && str_contains($all_products_html, '<p class="keyrano-preview__count">2 Produkte</p>'), 'Unfiltered results do not use the shop title and plural count');
$view = \KeyRaNo\Storefront\Kinguin_Preview::view($preview_payload, 'missing');
assert_true(404 === $view['status'], 'Invalid preview facet was not rejected');
$not_found = true;
ob_start();
require __DIR__ . '/../templates/kinguin-preview.php';
$missing_preview_html = (string) ob_get_clean();
unset($not_found);
assert_true(str_contains($missing_preview_html, '<h1>Auswahl nicht verfügbar</h1>')
    && str_contains($missing_preview_html, 'Alle Produkte ansehen')
    && ! str_contains($missing_preview_html, 'Sandbox'), 'Missing results exposed an internal preview label or lost the catalog link');
$GLOBALS['keyrano_detail_fixture'] = [
    'status' => 'OK',
    'product' => $GLOBALS['keyrano_preview_fixture']['products'][0],
    'facets' => [$GLOBALS['keyrano_preview_fixture']['facets'][0]],
    'media' => [
        'description' => "Anbieter & Katalog.\n\nZweiter Absatz. <script>Testausgabe</script>",
        'translated' => true,
        'cover' => 'https://unrelated.example/cover.png',
        'thumbnail' => 'https://cdns.kinguin.net/products/thumb.png',
        'gallery' => ['https://cdns.kinguin.net/products/screenshot.png', 'https://cdns.kinguin.net/products/unsafe.svg'],
        'developers' => ['Sample Studio'],
        'publishers' => ['Sample Publisher'],
        'languages' => ['Englisch'],
        'releaseDate' => '2025-11-24',
    ],
];
$id = '0123456789abcdef01234567';
$detail_payload = $preview_bridge->kinguin_sandbox_preview($id);
$detail = \KeyRaNo\Storefront\Kinguin_Preview::detail($detail_payload, $id);
assert_true([
    'https://cdns.kinguin.net/products/thumb.png',
    'https://cdns.kinguin.net/products/screenshot.png',
] === $detail['images'], 'Detail did not try its approved alternate image');
assert_true(null === \KeyRaNo\Storefront\Kinguin_Preview::detail($detail_payload, '0123456789abcdef00000000'), 'Detail for the wrong product was accepted');
$view = null;
$filter = 'games';
ob_start();
require __DIR__ . '/../templates/kinguin-preview.php';
$detail_html = (string) ob_get_clean();
assert_true(str_contains($detail_html, 'Anbieter &amp; Katalog.') && str_contains($detail_html, 'Zweiter Absatz.') && str_contains($detail_html, 'Sample Studio'), 'German product description or facts missing');
assert_true(str_contains($detail_html, '<dt>Herausgeber</dt>') && str_contains($detail_html, '<time datetime="2025-11-24">24.11.2025</time>'), 'German labels or release date markup missing');
assert_true(1 === substr_count($detail_html, 'Übersetzungen mit DeepL') && strpos($detail_html, 'Übersetzungen mit DeepL') > strpos($detail_html, '</main>'), 'Translation credit appeared next to the product text or was missing from the footer');
assert_true(str_contains($detail_html, 'src="https://cdns.kinguin.net/products/screenshot.png"') && str_contains($detail_html, 'keyrano_kinguin_preview=games'), 'Product screenshot or category back link missing');
assert_true(str_contains($detail_html, 'data-keyrano-gallery-image') && str_contains($detail_html, 'src="https://cdns.kinguin.net/products/thumb.png"'), 'Detail cover or gallery is missing failure handling');
assert_true(! preg_match('/<script>|unsafe\.svg|unrelated\.example|add-to-cart/', $detail_html), 'Detail rendered unsafe content or a purchase control');
$detail_payload['media']['translated'] = false;
assert_true('' === \KeyRaNo\Storefront\Kinguin_Preview::detail($detail_payload, $id)['description'], 'Detail renders original-language descriptions before localization');
unset($detail, $filter);
$GLOBALS['keyrano_test_environment'] = 'production';
$_GET['keyrano_kinguin_preview'] = 'all';
assert_true(! \KeyRaNo\Storefront\Kinguin_Preview::requested() && null === $preview_bridge->kinguin_sandbox_preview(), 'Preview is enabled in production');
assert_true(! str_contains($header_filter('', $header_block), 'keyrano_kinguin_preview'), 'Preview link is visible in production');
unset($GLOBALS['keyrano_test_environment'], $_GET['keyrano_kinguin_preview']);
$GLOBALS['keyrano_remote_requests'] = [];
$GLOBALS['keyrano_layout_front'] = 'posts';
assert_true(str_contains($header_filter('', $header_block), 'href="/shop/#keyrano-katalog"'), 'Storefront catalog does not point to the separate shop page');
unset($GLOBALS['keyrano_layout_front']);
$GLOBALS['keyrano_layout_logo'] = 42;
assert_true(str_contains($header_filter('', $header_block), 'configured-logo.webp'), 'Storefront ignored the configured WordPress logo');
unset($GLOBALS['keyrano_layout_logo']);
assert_true('Blog' === $title_filter('Blog', $title_block), 'Shop search was injected on an unrelated page');
$GLOBALS['keyrano_layout_shop'] = true;
$catalog = $title_filter('', $title_block);
assert_true(str_contains($catalog, '<h1>Games &amp; digitale Keys</h1>') && str_contains($catalog, 'keyrano-hero.webp'), 'Catalog heading or brand art is missing');
assert_true('Heading' === $title_filter('Heading', ['attrs' => ['level' => 2]]), 'Storefront replaced a secondary heading');
unset($GLOBALS['keyrano_layout_shop']);
$GLOBALS['keyrano_layout_term'] = 'Spiele & Software';
assert_true(str_contains($title_filter('', $title_block), '<h1>Spiele &amp; Software</h1>'), 'Catalog did not preserve the product category heading');
unset($GLOBALS['keyrano_layout_term']);
$GLOBALS['keyrano_layout_query'] = 'Spiele " & Software';
$GLOBALS['keyrano_layout_post_type'] = 'post';
assert_true('Blogsuche' === $title_filter('Blogsuche', $title_block), 'Catalog replaced ordinary blog search');
$GLOBALS['keyrano_layout_post_type'] = 'product';
assert_true(str_contains($header_filter('', $header_block), 'value="Spiele &quot; &amp; Software"'), 'Product search term is not safely escaped');
unset($GLOBALS['keyrano_layout_query'], $GLOBALS['keyrano_layout_post_type']);

$cart_layout = $GLOBALS['keyrano_test_filter_callbacks']['render_block_woocommerce/cart']['callback'];
$checkout_layout = $GLOBALS['keyrano_test_filter_callbacks']['render_block_woocommerce/checkout']['callback'];
$GLOBALS['keyrano_layout_cart'] = true;
$cart_block = '<div>Original cart contents</div>';
$cart_html = $cart_layout($cart_block);
assert_true(str_contains($cart_html, 'aria-current="step">Warenkorb') && str_ends_with($cart_html, $cart_block), 'The native cart was replaced or its current step is missing');
unset($GLOBALS['keyrano_layout_cart']);
$GLOBALS['keyrano_layout_checkout'] = true;
$checkout_block = '<form>Original checkout contents</form>';
$checkout_html = $checkout_layout($checkout_block);
assert_true(str_contains($checkout_html, 'aria-current="step">Kasse') && str_ends_with($checkout_html, $checkout_block), 'The native checkout was replaced or its current step is missing');
assert_true(str_contains($checkout_html, 'Testzahlung') && str_contains($checkout_html, 'href="/cart/"'), 'Checkout lacks the staging notice or cart return link');
$GLOBALS['keyrano_test_environment'] = 'production';
assert_true(! str_contains($checkout_layout($checkout_block), 'Testzahlung'), 'The staging notice leaked into a non-staging checkout');
unset($GLOBALS['keyrano_test_environment']);
$GLOBALS['keyrano_layout_endpoint'] = true;
assert_true($checkout_block === $checkout_layout($checkout_block), 'Checkout styling injected UI into an order endpoint');
unset($GLOBALS['keyrano_layout_checkout'], $GLOBALS['keyrano_layout_endpoint']);

$term_filter = $GLOBALS['keyrano_test_filter_callbacks']['render_block_data']['callback'];
$product_terms = ['blockName' => 'core/post-terms', 'attrs' => ['term' => 'product_cat', 'prefix' => 'Category: ']];
assert_true($product_terms === $term_filter($product_terms), 'The store changed non-product category labels');
$GLOBALS['keyrano_layout_product'] = true;
assert_true('Kategorie: ' === $term_filter($product_terms)['attrs']['prefix'], 'Default product category label was not localized');
$product_terms['attrs']['prefix'] = 'Sortiment: ';
assert_true($product_terms === $term_filter($product_terms), 'The store replaced an edited category label');
unset($GLOBALS['keyrano_layout_product']);

$product = new WC_Product_Simple();
$product->update_meta_data('_keyrano_managed', '1');
$product->update_meta_data('_keyrano_activation', 'Steam & Partner');
ob_start();
\KeyRaNo\Storefront\Plugin::product_facts();
$facts = (string) ob_get_clean();
assert_true(str_contains($facts, 'Steam &amp; Partner') && ! str_contains($facts, 'Plattform') && ! str_contains($facts, 'Region'), 'Product facts must escape known values and omit empty fields');
unset($product);

/** @param array<string, mixed> $fixture */
function render_order_detail(array $fixture): string
{
    $order = $fixture;
    ob_start();
    require dirname(__DIR__) . '/templates/account-order-detail.php';
    return (string) ob_get_clean();
}

/** @param array<int, array<string, mixed>> $fixtures */
function render_orders(array $fixtures, bool $is_unavailable = false): string
{
    $orders = $fixtures;
    $unavailable = $is_unavailable;
    ob_start();
    require dirname(__DIR__) . '/templates/account-orders.php';
    return (string) ob_get_clean();
}

function render_template(string $template): string
{
    ob_start();
    require dirname(__DIR__) . '/templates/' . $template;
    return (string) ob_get_clean();
}

function render_support(array $support_cases, array $owned_orders, bool $is_unavailable = false): string
{
    $cases = $support_cases;
    $orders = $owned_orders;
    $unavailable = $is_unavailable;
    ob_start();
    require dirname(__DIR__) . '/templates/account-support.php';
    return (string) ob_get_clean();
}

foreach (['init', 'woocommerce_account_meine-kaeufe_endpoint', 'woocommerce_account_kauf-details_endpoint', 'woocommerce_account_kauf-hinzufuegen_endpoint', 'woocommerce_account_support_endpoint', 'woocommerce_account_support-details_endpoint', 'woocommerce_before_edit_account_form', 'woocommerce_edit_account_form_start', 'admin_post_keyrano_reveal', 'admin_post_keyrano_claim_purchase', 'admin_post_keyrano_invoice', 'admin_post_nopriv_keyrano_invoice', 'admin_post_keyrano_support_create', 'admin_post_keyrano_support_reply', 'woocommerce_blocks_loaded'] as $hook) {
    assert_true(in_array($hook, $GLOBALS['keyrano_test_actions'], true), 'Missing hook: ' . $hook);
}
assert_true(in_array('woocommerce_account_menu_items', $GLOBALS['keyrano_test_filters'], true), 'Missing account menu filter');
assert_true(in_array('woocommerce_account_menu_item_classes', $GLOBALS['keyrano_test_filters'], true), 'Missing account navigation class filter');
assert_true(in_array('woocommerce_account_dashboard', $GLOBALS['keyrano_test_actions'], true), 'Missing account dashboard links hook');
assert_true(in_array('woocommerce_payment_gateways', $GLOBALS['keyrano_test_filters'], true), 'Synthetic staging gateways are not registered');
assert_true(in_array('woocommerce_thankyou_order_received_title', $GLOBALS['keyrano_test_filters'], true), 'Order Confirmation Block title filter is not registered');
assert_true(in_array('woocommerce_thankyou_order_received_text', $GLOBALS['keyrano_test_filters'], true), 'Order Confirmation Block text filter is not registered');
assert_true(in_array('render_block_woocommerce/order-confirmation-status', $GLOBALS['keyrano_test_filters'], true), 'Order Confirmation Block output filter is not registered');
$account = new \KeyRaNo\Storefront\Account(new FakeBridge());
$menu = $account->menu_items(['dashboard' => 'Dashboard', 'edit-account' => 'Kontodetails', 'extension' => 'Extension', 'customer-logout' => 'Abmelden']);
assert_true(['dashboard', 'meine-kaeufe', 'support', 'kauf-hinzufuegen', 'edit-account', 'extension', 'customer-logout'] === array_keys($menu), 'Account navigation did not prioritize the primary customer tasks or dropped a native endpoint');
$GLOBALS['keyrano_account_query'] = ['kauf-details' => '20000000-0000-4000-8000-000000000001'];
assert_true(['item', 'is-active'] === $account->menu_item_classes(['item'], 'meine-kaeufe'), 'Purchase detail does not highlight its parent');
assert_true(['item'] === $account->menu_item_classes(['item'], 'support'), 'Purchase detail incorrectly highlights Support');
$GLOBALS['keyrano_account_query'] = ['support-details' => 'f1569577-1478-4a9b-9c2f-94d16f021e4d'];
assert_true(['item', 'is-active'] === $account->menu_item_classes(['item'], 'support'), 'Support detail does not highlight its parent');
assert_true(['is-active'] === $account->menu_item_classes(['is-active'], 'support'), 'Support link duplicates its native active class');
unset($GLOBALS['keyrano_account_query']);
ob_start();
$account->render_dashboard_links();
$dashboard_links = (string) ob_get_clean();
foreach (['meine-kaeufe', 'support', 'edit-account'] as $endpoint) {
    assert_true(str_contains($dashboard_links, 'href="/my-account/' . $endpoint . '/"'), 'Dashboard shortcut is absent: ' . $endpoint);
}
ob_start();
$account->render_claim_shell();
$claim_form = (string) ob_get_clean();
assert_true(false !== strpos($claim_form, 'type="password"'), 'Guest claim code is not protected as a password input');
assert_true(false !== strpos($claim_form, 'keyrano_claim_purchase'), 'Guest claim form is not CSRF-bound');
assert_true(false === stripos($claim_form, 'Bestellnummer'), 'Guest claim form exposes an unnecessary order identifier');
$support_html = render_support([], []);
assert_true(false !== strpos($support_html, 'Neue Supportanfrage'), 'Customer support form is absent');
assert_true(false !== strpos($support_html, 'keyrano_support_create'), 'Customer support form is not nonce-bound');
assert_true(false !== strpos($support_html, 'Teile keine Passwörter'), 'Customer support safety guidance is absent');
assert_true(false === stripos($support_html, 'interne notiz'), 'Customer support page exposes internal visibility');
$case_fixture = [
    'id' => 'f1569577-1478-4a9b-9c2f-94d16f021e4d',
    'category' => 'ACCOUNT_PROBLEM',
    'status' => 'OPEN',
    'updatedAt' => '2026-09-17T10:00:00Z',
];
$support_list = render_support([$case_fixture], []);
assert_true(str_contains($support_list, 'Kontoproblem'), 'Populated support list does not render the case category');
assert_true(str_contains($support_list, 'Support-ID: f1569577-1478</span>'), 'Customer support list does not show the short case ID');
assert_true(str_contains($support_list, '/my-account/support-details/' . $case_fixture['id'] . '/'), 'Populated support list does not link to the case');
assert_true(strpos($support_list, 'Meine Supportfälle') < strpos($support_list, 'Neue Supportanfrage'), 'Existing cases should be shown before the creation form');
assert_true(str_contains($support_list, 'keyrano-badge--active">Offen'), 'Open case status is not shown');
$render_support_detail = static function (array $support_case): string {
    $messages = [['authorType' => 'OPERATOR', 'createdAt' => '2026-09-17T10:00:00Z', 'body' => 'Synthetic customer-visible reply']];
    ob_start();
    require dirname(__DIR__) . '/templates/account-support-detail.php';
    return (string) ob_get_clean();
};
$support_detail = $render_support_detail($case_fixture);
assert_true(str_contains($support_detail, 'Kontoproblem'), 'Customer support detail does not render the case category');
assert_true(str_contains($support_detail, 'Support-ID: f1569577-1478</span>'), 'Customer support detail does not show the short case ID');
assert_true(str_contains($support_detail, 'Synthetic customer-visible reply'), 'Customer support detail does not render the reply');
assert_true(str_contains($support_detail, 'keyrano_support_reply'), 'Open support case does not offer a reply');
$closed_support = $render_support_detail(array_replace($case_fixture, ['status' => 'CLOSED']));
assert_true(! str_contains($closed_support, 'keyrano_support_reply') && str_contains($closed_support, 'Synthetic customer-visible reply'), 'Closed case should keep its history without a reply form');
$render_support_confirmation = static function (?string $case_id, bool $email_accepted, string $result = 'CREATED'): string {
    ob_start();
    require dirname(__DIR__) . '/templates/account-support-result.php';
    return (string) ob_get_clean();
};
$support_confirmation = $render_support_confirmation($case_fixture['id'], true);
assert_true(str_contains($support_confirmation, '<strong>f1569577-1478</strong>'), 'Support confirmation does not show the short case ID');
assert_true(str_contains($support_confirmation, 'Sie erhalten zusätzlich eine E-Mail'), 'Accepted support email not acknowledged');
$case_href = 'href="/my-account/support-details/' . $case_fixture['id'] . '/"';
assert_true(str_contains($support_confirmation, $case_href), 'Successful creation does not link back to its case');
assert_true(str_contains($render_support_confirmation($case_fixture['id'], false, 'UPDATED'), $case_href), 'Successful reply does not link back to its case');
assert_true(! str_contains($render_support_confirmation($case_fixture['id'], false, 'FAILED'), $case_href), 'Failed action leaks a case link');
assert_true(! str_contains($render_support_confirmation(null, false, 'CREATED'), 'Supportfall öffnen'), 'Missing case ID generated a case link');
$support_without_email = $render_support_confirmation($case_fixture['id'], false);
assert_true(str_contains($support_without_email, '<strong>f1569577-1478</strong>'), 'Failed mail must not hide the short case ID');
assert_true(str_contains($support_without_email, 'konnte nicht versendet werden'), 'Failed support email must be disclosed');
assert_true('Bezahlt' === \KeyRaNo\Storefront\Plugin::status_label('CAPTURED'), 'Captured status was not localized');
assert_true('In Bearbeitung' === \KeyRaNo\Storefront\Plugin::status_label('FULFILLMENT_PENDING'), 'Fulfillment status was not presented safely');
assert_true('Ausstehend' === \KeyRaNo\Storefront\Plugin::status_label('PENDING'), 'Pending order status was not localized');
assert_true('Abgeschlossen' === \KeyRaNo\Storefront\Plugin::status_label('COMPLETED'), 'Completed order status was not localized');
assert_true('Aktion erforderlich' === \KeyRaNo\Storefront\Plugin::status_label('ACTION_REQUIRED'), 'Action-required order status was not localized');
assert_true('Storniert' === \KeyRaNo\Storefront\Plugin::status_label('CANCELLED'), 'Cancelled order status was not localized');
assert_true('Erstattet' === \KeyRaNo\Storefront\Plugin::status_label('REFUNDED'), 'Refunded order status was not localized');
assert_true('Ausstehend' === \KeyRaNo\Storefront\Plugin::invoice_status_label('PENDING'), 'Pending invoice status was not localized');
assert_true('Fehlgeschlagen' === \KeyRaNo\Storefront\Plugin::invoice_status_label('FAILED'), 'Failed invoice status was not localized');
assert_true('danger' === \KeyRaNo\Storefront\Plugin::status_tone('FAILED'), 'Failed status did not receive a safe warning tone');
assert_true('18,99 €' === \KeyRaNo\Storefront\Plugin::money_label('1899', 'EUR'), 'Minor-unit total was not formatted for the German storefront');
assert_true('Nicht verfügbar' === \KeyRaNo\Storefront\Plugin::money_label('invalid', 'EUR'), 'Malformed amount did not fail closed in presentation');
assert_true('In Bearbeitung' === \KeyRaNo\Storefront\Plugin::status_label('UNKNOWN_INTERNAL_STATE'), 'Unknown status did not use a safe customer label');
$orders_html = render_orders([
    [
        'createdAt' => '2026-08-30T12:00:00.000Z',
        'currency' => 'EUR',
        'fulfillmentAvailable' => true,
        'orderId' => '20000000-0000-4000-8000-000000000001',
        'productKey' => 'TEST-OVERVIEW-MUST-NOT-LEAK',
        'productTitle' => 'Neonpfad: Berlin',
        'status' => 'READY',
        'totalMinor' => '1299',
    ],
    [
        'createdAt' => '2026-08-31T12:00:00.000Z',
        'currency' => 'EUR',
        'fulfillmentAvailable' => false,
        'orderId' => '20000000-0000-4000-8000-000000000002',
        'productTitle' => 'Arena Eleven',
        'status' => 'FULFILLMENT_PENDING',
        'totalMinor' => '2199',
    ],
]);
assert_true(str_contains($orders_html, '<h2>Meine Käufe</h2>'), 'Purchase overview heading is absent');
assert_true(false !== strpos($orders_html, '12,99 €'), 'Purchase total is absent');
assert_true(false !== strpos($orders_html, 'Bereit'), 'Ready purchase status is absent');
assert_true(false !== strpos($orders_html, 'In Bearbeitung'), 'Pending purchase status is absent');
assert_true(false !== strpos($orders_html, 'Key verfügbar'), 'Safe key availability badge is absent');
assert_true(false !== strpos($orders_html, 'Details ansehen'), 'Purchase detail action is absent');
assert_true(false === strpos($orders_html, 'TEST-OVERVIEW-MUST-NOT-LEAK'), 'Product Key leaked into purchase overview HTML');
$empty_orders_html = render_orders([]);
assert_true(false !== strpos($empty_orders_html, 'Sobald du etwas kaufst, erscheint es hier.'), 'Purchase empty state is incomplete');
$unavailable_orders_html = render_orders([], true);
assert_true(false !== strpos($unavailable_orders_html, 'Bitte versuche es später erneut.'), 'Purchase unavailable state is incomplete');
$claim_html = render_template('account-claim.php');
assert_true(false !== strpos($claim_html, '<form'), 'Active claim form is absent');
assert_true(false !== strpos($claim_html, 'type="password"'), 'Claim code is not protected as a password input');
assert_true(false !== strpos($claim_html, 'keyrano_claim_purchase'), 'Claim form is not bound to the secure action');
assert_true(false === strpos($claim_html, 'disabled'), 'Active claim controls remain disabled');
assert_true(false === stripos($claim_html, 'Bestellnummer'), 'Claim form requests an unnecessary order identifier');
$details_header_html = render_template('account-details-header.php');
assert_true(false !== strpos($details_header_html, 'Verwalte deine persönlichen Daten und deinen Login.'), 'Account details presentation header is absent');
$base_order_detail = [
    'createdAt' => '2026-08-30T12:00:00.000Z',
    'currency' => 'EUR',
    'fulfillment' => ['keyAccessAvailable' => false],
    'invoice' => ['downloadAvailable' => false, 'status' => 'PENDING'],
    'orderId' => '20000000-0000-4000-8000-000000000001',
    'productKey' => 'TEST-AAAAA-BBBBB-CCCCC',
    'productTitle' => 'Orbital Tactics',
    'status' => 'FULFILLMENT_PENDING',
    'totalMinor' => '1899',
];
$pending_detail = render_order_detail($base_order_detail);
assert_true(false !== strpos($pending_detail, '30.08.2026'), 'German order date is absent from purchase detail');
assert_true(false !== strpos($pending_detail, '18,99 €'), 'German total is absent from purchase detail');
assert_true(false !== strpos($pending_detail, 'Die Rechnung wird erstellt, sobald deine Bestellung abgeschlossen ist.'), 'Pending invoice guidance is absent');
assert_true(false === strpos($pending_detail, 'value="keyrano_invoice"'), 'Pending invoice rendered an active download path');
assert_true(false === strpos($pending_detail, 'TEST-AAAAA-BBBBB-CCCCC'), 'Product Key leaked into initial purchase HTML');
$GLOBALS['keyrano_nonce_fields'] = [];
$available_detail = render_order_detail(array_replace_recursive($base_order_detail, [
    'fulfillment' => ['keyAccessAvailable' => true],
    'invoice' => ['downloadAvailable' => true, 'status' => 'AVAILABLE'],
]));
assert_true(false !== strpos($available_detail, 'value="keyrano_invoice"'), 'Available invoice secure form is absent');
assert_true(false !== strpos($available_detail, 'value="keyrano_reveal"'), 'Existing reveal form is absent');
assert_true(false !== strpos($available_detail, 'name="_wpnonce"'), 'Secure action nonce is absent from rendered HTML');
assert_true(false === strpos($available_detail, 'TEST-AAAAA-BBBBB-CCCCC'), 'Product Key leaked from available purchase HTML');
$invoice_nonce = array_values(array_filter(
    $GLOBALS['keyrano_nonce_fields'],
    static fn (array $field): bool => str_starts_with($field['action'], 'keyrano_invoice_')
));
assert_true(1 === count($invoice_nonce), 'Invoice form did not render exactly one dedicated nonce');
assert_true(false === $invoice_nonce[0]['referer'] && true === $invoice_nonce[0]['display'], 'Invoice nonce rendering contract changed');
$pdf = "%PDF-1.4\nsynthetic invoice\n%%EOF\n";
$invoice_payload = [
    '_httpStatus' => 200,
    'document' => ['body' => base64_encode($pdf), 'contentType' => 'application/pdf', 'encoding' => 'base64'],
    'status' => 'AVAILABLE',
];
assert_true($pdf === \KeyRaNo\Storefront\Invoice_Document_Response::decode($invoice_payload), 'Valid signed bridge invoice payload was not decoded');
assert_true(null === \KeyRaNo\Storefront\Invoice_Document_Response::decode(array_merge($invoice_payload, ['filename' => "bad\r\nInjected: yes"])), 'Unexpected invoice response fields were accepted');
$wrong_type = $invoice_payload;
$wrong_type['document']['contentType'] = 'text/html';
assert_true(null === \KeyRaNo\Storefront\Invoice_Document_Response::decode($wrong_type), 'Non-PDF invoice content type was accepted');
$bad_pdf = $invoice_payload;
$bad_pdf['document']['body'] = base64_encode("%PDF-1.4\nmissing trailer");
assert_true(null === \KeyRaNo\Storefront\Invoice_Document_Response::decode($bad_pdf), 'Malformed PDF framing was accepted');
$oversized_pdf = $invoice_payload;
$oversized_pdf['document']['body'] = str_repeat('A', 700001);
assert_true(null === \KeyRaNo\Storefront\Invoice_Document_Response::decode($oversized_pdf), 'Oversized invoice envelope was accepted');
assert_true(
    \KeyRaNo\Storefront\Invoice_Document_Response::has_exact_request_fields(['_wpnonce' => 'nonce', 'action' => 'keyrano_invoice', 'order_id' => '20000000-0000-4000-8000-000000000001']),
    'Exact invoice action fields were rejected'
);
assert_true(
    ! \KeyRaNo\Storefront\Invoice_Document_Response::has_exact_request_fields(['_wpnonce' => 'nonce', 'action' => 'keyrano_invoice', 'invoiceId' => '../private', 'order_id' => '20000000-0000-4000-8000-000000000001']),
    'Unexpected invoice authority fields were accepted'
);
$invoice_headers = \KeyRaNo\Storefront\Invoice_Document_Response::headers(strlen($pdf));
assert_true('attachment; filename="keyrano-rechnung.pdf"' === ($invoice_headers['Content-Disposition'] ?? null), 'Invoice filename is not fixed and safe');
assert_true(false !== strpos((string) ($invoice_headers['Cache-Control'] ?? ''), 'no-store'), 'Invoice response is cacheable');
$gateways = \KeyRaNo\Storefront\Checkout_Registration_Loader::gateways([]);
assert_true(3 === count($gateways), 'Expected three explicit synthetic checkout outcomes');
$promotion_product = new WC_Product_Simple();
$promotion_product->set_regular_price('12.99');
$promotion_product->update_meta_data('_keyrano_managed', '1');
$promotion_product->update_meta_data('_keyrano_public_reference', 'synthetic-de-adventure');
$GLOBALS['keyrano_cart'] = new WC_Cart([['data' => $promotion_product, 'quantity' => 1]]);
$promotion_filter = $GLOBALS['keyrano_test_filter_callbacks']['woocommerce_get_shop_coupon_data']['callback'];
$GLOBALS['keyrano_remote_requests'] = [];
$promotion_data = $promotion_filter(false, 'staging20');
assert_true(is_array($promotion_data), 'Applicable authoritative promotion was not exposed as a virtual WooCommerce coupon');
assert_true('2.59' === ($promotion_data['amount'] ?? null), 'Authoritative promotion amount changed in WooCommerce');
assert_true('fixed_cart' === ($promotion_data['discount_type'] ?? null), 'WooCommerce coupon type is not the bounded fixed quote');
assert_true(true === ($promotion_data['individual_use'] ?? null), 'Promotion became combinable');
assert_true(1 === count($GLOBALS['keyrano_remote_requests']), 'Promotion quote did not use exactly one bridge request');
$promotion_request = $GLOBALS['keyrano_remote_requests'][0];
assert_true(false !== str_ends_with((string) $promotion_request['url'], '/v1/promotions/quote'), 'Promotion quote used the wrong bridge route');
assert_true('1' === ($promotion_request['arguments']['headers']['X-KeyRaNo-CSRF-Verified'] ?? null), 'Promotion quote was not CSRF verified');
$GLOBALS['keyrano_cart'] = new WC_Cart([['data' => $promotion_product, 'quantity' => 2]]);
assert_true(false === $promotion_filter(false, 'staging20'), 'Multi-quantity cart accepted a promotion');
$GLOBALS['keyrano_cart'] = null;
$success_gateway = new \KeyRaNo\Storefront\Checkout_Gateway_Success();
assert_true($success_gateway->is_available(), 'Synthetic success gateway is unavailable in staging');
$discounted_order = new WC_Order(20, 'customer-a@example.test', 99);
$discounted_order->set_items('line_item', [new WC_Order_Item_Product($promotion_product)]);
$discounted_order->set_items('coupon', [new WC_Order_Item_Coupon('staging20')]);
$GLOBALS['keyrano_order'] = $discounted_order;
$discounted_result = $success_gateway->process_payment(99);
assert_true('success' === ($discounted_result['result'] ?? null), 'Discounted checkout did not complete through the bridge');
$checkout_request = $GLOBALS['keyrano_remote_requests'][1] ?? null;
assert_true(is_array($checkout_request) && str_ends_with((string) $checkout_request['url'], '/v1/checkout'), 'Discounted checkout used the wrong bridge route');
$checkout_command = json_decode((string) $checkout_request['arguments']['body'], true);
assert_true('STAGING20' === ($checkout_command['promotionCode'] ?? null), 'WooCommerce order omitted its authoritative promotion code');
assert_true('1040' === ($checkout_command['expectedTotalMinor'] ?? null), 'WooCommerce order did not send the discounted total');
$GLOBALS['keyrano_order'] = new WC_Order(21);
assert_true(
    ['result' => 'failure'] === $success_gateway->process_payment(100),
    'A checkout for another WordPress customer was not denied'
);
assert_true(1 === count($GLOBALS['keyrano_notices']), 'Cross-customer checkout denial did not produce a safe notice');

$GLOBALS['keyrano_logged_in'] = false;
$guest_order = new WC_Order(0, 'guest-checkout@example.test');
$guest_order->update_meta_data('_keyrano_keycore_order_id', '20000000-0000-4000-8000-000000000099');
$guest_order->update_meta_data('_keyrano_checkout_status', 'CAPTURED');
$guest_order->update_meta_data('_keyrano_guest_claim_delivery', 'ACCEPTED');
$GLOBALS['keyrano_order'] = $guest_order;
ob_start();
$success_gateway->thankyou_page(101);
$guest_confirmation = (string) ob_get_clean();
assert_true(false !== strpos($guest_confirmation, 'KeyRaNo-Konto'), 'Guest confirmation omitted the account requirement');
assert_true(false !== strpos($guest_confirmation, 'derselben E-Mail-Adresse'), 'Guest confirmation omitted exact-email guidance');
assert_true(false === stripos($guest_confirmation, 'SYNTHETIC_'), 'Guest confirmation leaked claim or key material');

$failed_order = new WC_Order(20, 'customer-a@example.test', 102, 'failed', 'keyrano_synthetic_failure');
$failed_order->update_meta_data('_keyrano_checkout_status', 'FAILED');
$GLOBALS['keyrano_order'] = $failed_order;
$title_filter = $GLOBALS['keyrano_test_filter_callbacks']['woocommerce_thankyou_order_received_title']['callback'];
$text_filter = $GLOBALS['keyrano_test_filter_callbacks']['woocommerce_thankyou_order_received_text']['callback'];
$block_filter = $GLOBALS['keyrano_test_filter_callbacks']['render_block_woocommerce/order-confirmation-status']['callback'];
$failed_title = $title_filter('Bestellung fehlgeschlagen', $failed_order);
$failed_text = $text_filter('Generischer WooCommerce-Fehler', null);
assert_true('Zahlung fehlgeschlagen' === $failed_title, 'Order Confirmation Block retained the generic failed title');
assert_true(false !== strpos($failed_text, 'Es wurde keine Bestellung erfüllt und kein Produktschlüssel bereitgestellt.'), 'Block failure text is not deterministic');
assert_true(false !== strpos($failed_text, 'Zurück zum Warenkorb'), 'Block failure return path is missing');
assert_true(false !== strpos($failed_text, 'href="/cart/"'), 'Block failure return path does not target the cart');
assert_true(false === strpos($failed_text, 'Generischer WooCommerce-Fehler'), 'Generic WooCommerce failure text remained visible');
assert_true($failed_title === $title_filter('Bestellung fehlgeschlagen', $failed_order), 'Refreshed failure title changed');
assert_true($failed_text === $text_filter('Generischer WooCommerce-Fehler', null), 'Refreshed failure text changed');
$failed_block = '<div class="wp-block-woocommerce-order-confirmation-status wc-block-order-confirmation-status"><h1>' . $failed_title . '</h1><p>' . $failed_text . '</p><p class="wc-block-order-confirmation-status__actions"><a href="/checkout/order-pay/102/">Erneut versuchen</a></p></div>';
$filtered_failed_block = $block_filter($failed_block);
assert_true(false !== strpos($filtered_failed_block, 'wc-block-order-confirmation-status__actions" hidden="hidden" aria-hidden="true"'), 'WooCommerce failed-order retry action remains visible');
assert_true(false !== strpos($filtered_failed_block, 'Zurück zum Warenkorb'), 'Approved failure cart action was removed');
ob_start();
$success_gateway->thankyou_page(102);
$failed_confirmation = (string) ob_get_clean();
assert_true('' === $failed_confirmation, 'Block failure result was duplicated by the Additional Information hook');

$cancelled_order = new WC_Order(20, 'customer-a@example.test', 103, 'cancelled', 'keyrano_synthetic_cancel');
$cancelled_order->update_meta_data('_keyrano_checkout_status', 'CANCELLED');
$GLOBALS['keyrano_order'] = $cancelled_order;
$cancelled_title = $title_filter('Bestellung abgebrochen', $cancelled_order);
$cancelled_text = $text_filter('Die Bestellung wurde storniert.', $cancelled_order);
assert_true('Zahlung abgebrochen' === $cancelled_title, 'Order Confirmation Block retained the generic cancelled title');
assert_true(false !== strpos($cancelled_text, 'Es wurde keine Bestellung erfüllt und kein Produktschlüssel bereitgestellt.'), 'Block cancellation text is not deterministic');
assert_true(false !== strpos($cancelled_text, 'Zurück zum Warenkorb'), 'Block cancellation return path is missing');
assert_true(false !== strpos($cancelled_text, 'href="/cart/"'), 'Block cancellation return path does not target the cart');
assert_true(false === strpos($cancelled_text, 'Die Bestellung wurde storniert.'), 'Generic WooCommerce cancellation text remained visible');
assert_true($cancelled_title === $title_filter('Bestellung abgebrochen', $cancelled_order), 'Refreshed cancellation title changed');
assert_true($cancelled_text === $text_filter('Die Bestellung wurde storniert.', $cancelled_order), 'Refreshed cancellation text changed');
$cancelled_block = '<div class="wp-block-woocommerce-order-confirmation-status wc-block-order-confirmation-status"><h1>' . $cancelled_title . '</h1><p>' . $cancelled_text . '</p><p class="wc-block-order-confirmation-status__actions"><a href="/checkout/order-pay/103/">Erneut versuchen</a></p></div>';
$filtered_cancelled_block = $block_filter($cancelled_block);
assert_true(false !== strpos($filtered_cancelled_block, 'wc-block-order-confirmation-status__actions" hidden="hidden" aria-hidden="true"'), 'WooCommerce cancelled-order retry action remains visible');
assert_true(false !== strpos($filtered_cancelled_block, 'Zurück zum Warenkorb'), 'Approved cancellation cart action was removed');
ob_start();
$success_gateway->thankyou_page(103);
$cancelled_confirmation = (string) ob_get_clean();
assert_true('' === $cancelled_confirmation, 'Block cancellation result was duplicated by the Additional Information hook');

$unrelated_order = new WC_Order(20, 'customer-a@example.test', 104, 'failed', 'bacs');
$unrelated_order->update_meta_data('_keyrano_checkout_status', 'FAILED');
$GLOBALS['keyrano_order'] = $unrelated_order;
assert_true('Bestellung fehlgeschlagen' === $title_filter('Bestellung fehlgeschlagen', $unrelated_order), 'Unrelated failed order title was changed');
assert_true('Generischer WooCommerce-Fehler' === $text_filter('Generischer WooCommerce-Fehler', $unrelated_order), 'Unrelated failed order text was changed');
$unrelated_block = '<div class="wp-block-woocommerce-order-confirmation-status wc-block-order-confirmation-status"><p class="wc-block-order-confirmation-status__actions"><a href="/checkout/order-pay/104/">Erneut versuchen</a></p></div>';
assert_true($unrelated_block === $block_filter($unrelated_block), 'Unrelated WooCommerce retry action was hidden');

$inconsistent_order = new WC_Order(20, 'customer-a@example.test', 105, 'pending', 'keyrano_synthetic_failure');
$inconsistent_order->update_meta_data('_keyrano_checkout_status', 'FAILED');
$GLOBALS['keyrano_order'] = $inconsistent_order;
assert_true('Bestellung ausstehend' === $title_filter('Bestellung ausstehend', $inconsistent_order), 'Inconsistent synthetic order title was changed');
assert_true('Ausstehende Bestellung' === $text_filter('Ausstehende Bestellung', $inconsistent_order), 'Inconsistent synthetic order text was changed');
$GLOBALS['keyrano_logged_in'] = true;

$bridge = new FakeBridge();
$publisher = new Publisher($bridge);
assert_true($publisher->sync(), 'Initial publisher sync failed');
assert_true(2 === count($GLOBALS['keyrano_products']), 'Create did not publish exactly two products');
$first = wc_get_product(wc_get_product_id_by_sku('keyrano-safe-one'));
assert_true([6] === $first?->get_category_ids(), 'Published game does not appear in its catalog category');
$first?->set_category_ids([7]);
assert_true(
    'Safe staging description' === ($first?->state()['data']['description'] ?? null),
    'Initial owned description field was not published'
);
$bridge->products[0]['description'] = 'Updated staging description';
assert_true($publisher->sync(), 'Repeated publisher sync failed');
assert_true(2 === count($GLOBALS['keyrano_products']), 'Repeated sync created duplicates');
$first = wc_get_product(wc_get_product_id_by_sku('keyrano-safe-one'));
assert_true([7] === $first?->get_category_ids(), 'Publisher replaced a manually assigned category');
assert_true(
    'Updated staging description' === ($first?->state()['data']['description'] ?? null),
    'Owned description field was not updated'
);

$bridge->products[0]['priceMinor'] = 1599;
$bridge->products[1]['publicationStatus'] = 'BLOCKED';
assert_true($publisher->sync(), 'Update publisher sync failed');
$first = wc_get_product(wc_get_product_id_by_sku('keyrano-safe-one'));
$second = wc_get_product(wc_get_product_id_by_sku('keyrano-safe-two'));
assert_true('15.99' === ($first?->state()['data']['price'] ?? null), 'Owned price field was not updated');
assert_true('draft' === ($second?->state()['data']['status'] ?? null), 'Removed or blocked product was not unpublished');
assert_true('hidden' === ($second?->state()['data']['visibility'] ?? null), 'Unpublished product remained visible');

$serialized = serialize($GLOBALS['keyrano_products']);
assert_true(false === stripos($serialized, 'supplier'), 'Supplier data leaked into WooCommerce product state');
$GLOBALS['keyrano_storefront_state'] = 'ONLINE';
putenv('KEYRANO_STAGING_STOREFRONT_CONTROL=true');
$maintenance = new \KeyRaNo\Storefront\Maintenance(new \KeyRaNo\Storefront\Bridge_Client());
$maintenance->guard();
assert_true(! isset($GLOBALS['keyrano_http_status']), 'Online storefront should not be interrupted');
$GLOBALS['keyrano_storefront_state'] = 'MAINTENANCE';
ob_start();
register_shutdown_function(static function (): void {
    $page = (string) ob_get_clean();
    assert_true(503 === ($GLOBALS['keyrano_http_status'] ?? null), 'Maintenance must return HTTP 503');
    assert_true(true === ($GLOBALS['keyrano_nocache'] ?? false), 'Maintenance must prohibit caching');
    assert_true(str_contains($page, 'Wartungsarbeiten') && ! str_contains($page, 'checkout'), 'Expected standalone maintenance page only');
    echo "KeyRaNo WordPress adapter tests passed\n";
});
$maintenance->guard();
assert_true(false, 'Maintenance must terminate public request rendering');
