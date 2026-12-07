<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Plugin
{
    /** @var array<int, true> */
    private static array $rendered_terminal_results = [];

    public static function register(): void
    {
        Coming_Soon::register();
        $bridge = new Bridge_Client();
        $account = new Account($bridge);
        $publisher = new Publisher($bridge);

        add_action('init', [(new Maintenance($bridge)), 'guard'], 0);
        add_action('init', [$account, 'register_endpoints']);
        add_action('init', [$publisher, 'maybe_sync'], 20);
        add_action('template_redirect', [(new Kinguin_Preview($bridge)), 'maybe_render'], 0);
        add_filter('woocommerce_account_menu_items', [$account, 'menu_items']);
        add_filter('woocommerce_account_menu_item_classes', [$account, 'menu_item_classes'], 10, 2);
        add_action('woocommerce_account_dashboard', [$account, 'render_dashboard_links']);
        add_action('woocommerce_account_meine-kaeufe_endpoint', [$account, 'render_orders']);
        add_action('woocommerce_account_kauf-details_endpoint', [$account, 'render_order_detail']);
        add_action('woocommerce_account_kauf-hinzufuegen_endpoint', [$account, 'render_claim_shell']);
        add_action('woocommerce_account_support_endpoint', [$account, 'render_support']);
        add_action('woocommerce_account_support-details_endpoint', [$account, 'render_support_detail']);
        add_action('woocommerce_before_edit_account_form', [$account, 'render_account_details_header']);
        add_action('woocommerce_edit_account_form_start', [$account, 'render_account_details_form_heading']);
        add_action('admin_post_keyrano_reveal', [$account, 'handle_reveal']);
        add_action('admin_post_nopriv_keyrano_reveal', [$account, 'handle_reveal']);
        add_action('admin_post_keyrano_claim_purchase', [$account, 'handle_claim']);
        add_action('admin_post_nopriv_keyrano_claim_purchase', [$account, 'handle_claim']);
        add_action('admin_post_keyrano_invoice', [$account, 'handle_invoice']);
        add_action('admin_post_nopriv_keyrano_invoice', [$account, 'handle_invoice']);
        add_action('admin_post_keyrano_support_create', [$account, 'handle_support_create']);
        add_action('admin_post_nopriv_keyrano_support_create', [$account, 'handle_support_create']);
        add_action('admin_post_keyrano_support_reply', [$account, 'handle_support_reply']);
        add_action('admin_post_nopriv_keyrano_support_reply', [$account, 'handle_support_reply']);
        add_filter('woocommerce_payment_gateways', [Checkout_Registration_Loader::class, 'gateways']);
        add_filter('woocommerce_get_shop_coupon_data', [self::class, 'promotion_coupon_data'], 10, 2);
        add_filter('woocommerce_thankyou_order_received_title', [self::class, 'terminal_order_received_title'], 10, 2);
        add_filter('woocommerce_thankyou_order_received_text', [self::class, 'terminal_order_received_text'], 10, 2);
        add_filter('render_block_woocommerce/order-confirmation-status', [self::class, 'terminal_order_confirmation_block']);
        add_action('woocommerce_blocks_loaded', [Checkout_Registration_Loader::class, 'blocks_loaded']);
        add_action('wp_enqueue_scripts', [self::class, 'assets']);
        add_filter('render_block_core/template-part', [Storefront::class, 'header'], 10, 2);
        add_filter('render_block_core/query-title', [Storefront::class, 'catalog_heading'], 10, 2);
        add_filter('render_block_data', [Storefront::class, 'product_term_labels']);
        add_filter('render_block_woocommerce/cart', [Storefront::class, 'cart_layout']);
        add_filter('render_block_woocommerce/checkout', [Storefront::class, 'checkout_layout']);
        add_action('woocommerce_single_product_summary', [self::class, 'product_facts'], 25);
        add_action('woocommerce_before_checkout_form', [self::class, 'checkout_notice'], 5);
        register_activation_hook(KEYRANO_PLUGIN_FILE, [self::class, 'activate']);
    }

    public static function activate(): void
    {
        (new Account(new Bridge_Client()))->register_endpoints();
        flush_rewrite_rules();
    }

    public static function assets(): void
    {
        $menu_path = KEYRANO_PLUGIN_DIR . '/assets/keyrano-product-menu.js';
        wp_enqueue_style(
            'keyrano-storefront',
            plugins_url('assets/keyrano.css', KEYRANO_PLUGIN_FILE),
            [],
            self::style_version()
        );
        wp_enqueue_script(
            'keyrano-product-menu',
            plugins_url('assets/keyrano-product-menu.js', KEYRANO_PLUGIN_FILE),
            [],
            is_file($menu_path) ? (string) filemtime($menu_path) : KEYCORE_PLATFORM_VERSION,
            true
        );
        if (Kinguin_Preview::requested()) {
            $preview_path = KEYRANO_PLUGIN_DIR . '/assets/keyrano-preview-images.js';
            wp_enqueue_script(
                'keyrano-preview-images',
                plugins_url('assets/keyrano-preview-images.js', KEYRANO_PLUGIN_FILE),
                [],
                is_file($preview_path) ? (string) filemtime($preview_path) : KEYCORE_PLATFORM_VERSION,
                true
            );
        }
    }

    public static function style_version(): string
    {
        $asset_path = KEYRANO_PLUGIN_DIR . '/assets/keyrano.css';
        return is_file($asset_path) ? (string) filemtime($asset_path) : KEYCORE_PLATFORM_VERSION;
    }

    public static function status_label(string $status): string
    {
        $labels = [
            'ACTION_REQUIRED' => __('Aktion erforderlich', 'keycore-platform'),
            'AVAILABLE' => __('Verfügbar', 'keycore-platform'),
            'CANCELLED' => __('Storniert', 'keycore-platform'),
            'CAPTURED' => __('Bezahlt', 'keycore-platform'),
            'COMPLETED' => __('Abgeschlossen', 'keycore-platform'),
            'DELIVERY_PENDING' => __('Lieferung wird vorbereitet', 'keycore-platform'),
            'FULFILLMENT_PENDING' => __('In Bearbeitung', 'keycore-platform'),
            'NOT_AVAILABLE' => __('Nicht verfügbar', 'keycore-platform'),
            'PAYMENT_CAPTURED' => __('Zahlung bestätigt', 'keycore-platform'),
            'PENDING' => __('Ausstehend', 'keycore-platform'),
            'PROCESSING' => __('In Bearbeitung', 'keycore-platform'),
            'READY' => __('Bereit', 'keycore-platform'),
            'REFUNDED' => __('Erstattet', 'keycore-platform'),
            'RETRIEVED' => __('Sicher hinterlegt', 'keycore-platform'),
            'SUCCEEDED' => __('Abgeschlossen', 'keycore-platform'),
        ];

        return $labels[$status] ?? __('In Bearbeitung', 'keycore-platform');
    }

    public static function invoice_status_label(string $status): string
    {
        $labels = [
            'AVAILABLE' => __('Verfügbar', 'keycore-platform'),
            'FAILED' => __('Fehlgeschlagen', 'keycore-platform'),
            'PENDING' => __('Ausstehend', 'keycore-platform'),
        ];

        return $labels[$status] ?? __('Nicht verfügbar', 'keycore-platform');
    }

    public static function status_tone(string $status): string
    {
        if (in_array($status, ['AVAILABLE', 'COMPLETED', 'READY', 'RETRIEVED', 'SUCCEEDED'], true)) {
            return 'positive';
        }
        if (in_array($status, ['ACTION_REQUIRED', 'BLOCKED', 'CANCELLED', 'FAILED'], true)) {
            return 'danger';
        }
        if (in_array($status, ['DELIVERY_PENDING', 'FULFILLMENT_PENDING', 'PENDING', 'PROCESSING'], true)) {
            return 'pending';
        }
        return 'neutral';
    }

    public static function support_reference(string $case_id): string
    {
        return substr($case_id, 0, 13);
    }

    public static function support_label(string $value): string
    {
        $labels = [
            'ACCOUNT_PROBLEM' => __('Kontoproblem', 'keycore-platform'),
            'CLOSED' => __('Geschlossen', 'keycore-platform'),
            'INVOICE_PROBLEM' => __('Rechnungsproblem', 'keycore-platform'),
            'IN_PROGRESS' => __('In Bearbeitung', 'keycore-platform'),
            'KEY_NOT_AVAILABLE' => __('Produktschlüssel nicht verfügbar', 'keycore-platform'),
            'OPEN' => __('Offen', 'keycore-platform'),
            'ORDER_STATUS' => __('Bestellstatus', 'keycore-platform'),
            'OTHER' => __('Sonstiges', 'keycore-platform'),
            'PAYMENT_PROBLEM' => __('Zahlungsproblem', 'keycore-platform'),
            'REFUND_REQUEST' => __('Erstattungsanfrage', 'keycore-platform'),
            'RESOLVED' => __('Gelöst', 'keycore-platform'),
            'WAITING_FOR_CUSTOMER' => __('Wartet auf deine Antwort', 'keycore-platform'),
            'WAITING_FOR_INTERNAL' => __('Wird intern geprüft', 'keycore-platform'),
        ];
        return $labels[$value] ?? __('Supportanfrage', 'keycore-platform');
    }

    public static function support_status_tone(string $status): string
    {
        return match ($status) {
            'RESOLVED' => 'positive',
            'WAITING_FOR_CUSTOMER' => 'pending',
            'OPEN', 'IN_PROGRESS', 'WAITING_FOR_INTERNAL' => 'active',
            default => 'neutral',
        };
    }

    public static function money_label(string $amount_minor, string $currency): string
    {
        $normalized_currency = strtoupper($currency);
        if (
            1 !== preg_match('/^\d{1,15}$/', $amount_minor) ||
            1 !== preg_match('/^[A-Z]{3}$/', $normalized_currency)
        ) {
            return __('Nicht verfügbar', 'keycore-platform');
        }

        $padded = str_pad(ltrim($amount_minor, '0'), 3, '0', STR_PAD_LEFT);
        $major = substr($padded, 0, -2);
        $minor = substr($padded, -2);
        $grouped_major = preg_replace('/\B(?=(\d{3})+(?!\d))/', '.', $major) ?? $major;
        $currency_label = 'EUR' === $normalized_currency ? '€' : $normalized_currency;

        return $grouped_major . ',' . $minor . ' ' . $currency_label;
    }

    public static function product_facts(): void
    {
        global $product;
        if (! $product instanceof \WC_Product || '1' !== $product->get_meta('_keyrano_managed', true)) {
            return;
        }
        $facts = [
            __('Plattform', 'keycore-platform') => $product->get_meta('_keyrano_platform', true),
            __('Region', 'keycore-platform') => $product->get_meta('_keyrano_region', true),
            __('Aktivierung', 'keycore-platform') => $product->get_meta('_keyrano_activation', true),
        ];
        $facts = array_filter($facts, static fn ($value): bool => is_string($value) && '' !== trim($value));
        if ([] === $facts) {
            return;
        }
        echo '<dl class="keyrano-product-facts">';
        foreach ($facts as $label => $value) {
            echo '<div><dt>' . esc_html($label) . '</dt><dd>' . esc_html((string) $value) . '</dd></div>';
        }
        echo '</dl>';
    }

    public static function checkout_notice(): void
    {
        if ('staging' === wp_get_environment_type()) {
            wc_print_notice(
                __('Staging-Checkout: Es erfolgt keine Live-Zahlung und keine echte Lieferantenbestellung.', 'keycore-platform'),
                'notice'
            );
        }
    }

    /** @return array<string, mixed>|false */
    public static function promotion_coupon_data(mixed $coupon_data, string $code): array|false
    {
        if ('staging' !== wp_get_environment_type() || false !== $coupon_data || ! function_exists('WC')) {
            return false === $coupon_data ? false : $coupon_data;
        }
        $cart = WC()->cart ?? null;
        if (! $cart instanceof \WC_Cart) {
            return false;
        }
        $items = array_values($cart->get_cart());
        if (1 !== count($items) || 1 !== (int) ($items[0]['quantity'] ?? 0)) {
            return false;
        }
        $product = $items[0]['data'] ?? null;
        if (! $product instanceof \WC_Product || '1' !== $product->get_meta('_keyrano_managed', true)) {
            return false;
        }
        $reference = sanitize_key((string) $product->get_meta('_keyrano_public_reference', true));
        $base_minor = self::minor_units((string) $product->get_price());
        if ('' === $reference || null === $base_minor) {
            return false;
        }
        $quote = (new Bridge_Client())->promotion_quote(strtoupper(trim($code)), $reference, $base_minor);
        $discount_minor = is_array($quote) ? (string) ($quote['discountAmountMinor'] ?? '') : '';
        if ('APPLICABLE' !== ($quote['status'] ?? '') || 1 !== preg_match('/^[1-9][0-9]{0,9}$/', $discount_minor)) {
            return false;
        }
        $amount = number_format(((int) $discount_minor) / 100, 2, '.', '');
        return [
            'amount' => $amount,
            'description' => __('Autoritativer KeyRaNo-Staging-Rabatt', 'keycore-platform'),
            'discount_type' => 'fixed_cart',
            'free_shipping' => false,
            'individual_use' => true,
            'usage_limit' => 0,
        ];
    }

    private static function minor_units(string $amount): ?string
    {
        $normalized = wc_format_decimal($amount, 2);
        if (1 !== preg_match('/^(0|[1-9][0-9]{0,7})\.[0-9]{2}$/', $normalized)) {
            return null;
        }
        [$whole, $fraction] = explode('.', $normalized, 2);
        return ltrim($whole . $fraction, '0') ?: '0';
    }

    public static function terminal_order_received_title(string $title, mixed $order): string
    {
        $terminal = self::terminal_checkout($order);
        if (null === $terminal) {
            return $title;
        }
        self::$rendered_terminal_results[$terminal['order']->get_id()] = true;
        return 'FAILED' === $terminal['status']
            ? __('Zahlung fehlgeschlagen', 'keycore-platform')
            : __('Zahlung abgebrochen', 'keycore-platform');
    }

    public static function terminal_order_received_text(string $text, mixed $order): string
    {
        $terminal = self::terminal_checkout($order);
        if (null === $terminal) {
            return $text;
        }
        self::$rendered_terminal_results[$terminal['order']->get_id()] = true;
        return '<span class="keyrano-checkout-terminal-message">' .
            esc_html__('Es wurde keine Bestellung erfüllt und kein Produktschlüssel bereitgestellt.', 'keycore-platform') .
            '</span> <a class="keyrano-checkout-terminal-return" href="' . esc_url(wc_get_cart_url()) . '">' .
            esc_html__('Zurück zum Warenkorb', 'keycore-platform') . '</a>';
    }

    public static function terminal_result_was_rendered(\WC_Order $order): bool
    {
        return true === (self::$rendered_terminal_results[$order->get_id()] ?? false);
    }

    public static function terminal_order_confirmation_block(string $content): string
    {
        if (null === self::terminal_checkout(null)) {
            return $content;
        }
        $processor = new \WP_HTML_Tag_Processor($content);
        if (! $processor->next_tag(['class_name' => 'wc-block-order-confirmation-status__actions'])) {
            return $content;
        }
        $processor->set_attribute('hidden', 'hidden');
        $processor->set_attribute('aria-hidden', 'true');
        return $processor->get_updated_html();
    }

    /** @return array{order:\WC_Order,status:'FAILED'|'CANCELLED'}|null */
    private static function terminal_checkout(mixed $candidate): ?array
    {
        $order = $candidate instanceof \WC_Order
            ? $candidate
            : wc_get_order((int) get_query_var('order-received'));
        if (! $order instanceof \WC_Order) {
            return null;
        }
        $status = (string) $order->get_meta('_keyrano_checkout_status', true);
        $expected = [
            'FAILED' => ['gateway' => 'keyrano_synthetic_failure', 'orderStatus' => 'failed'],
            'CANCELLED' => ['gateway' => 'keyrano_synthetic_cancel', 'orderStatus' => 'cancelled'],
        ][$status] ?? null;
        if (
            null === $expected ||
            $expected['gateway'] !== $order->get_payment_method() ||
            $expected['orderStatus'] !== $order->get_status()
        ) {
            return null;
        }
        return ['order' => $order, 'status' => $status];
    }
}

final class Checkout_Registration_Loader
{
    /** @param array<int, class-string> $gateways @return array<int, class-string> */
    public static function gateways(array $gateways): array
    {
        require_once KEYRANO_PLUGIN_DIR . '/includes/class-keyrano-checkout-gateway.php';
        return Checkout_Registration::gateways($gateways);
    }

    public static function blocks_loaded(): void
    {
        require_once KEYRANO_PLUGIN_DIR . '/includes/class-keyrano-checkout-gateway.php';
        require_once KEYRANO_PLUGIN_DIR . '/includes/class-keyrano-checkout-blocks.php';
        Checkout_Blocks_Registration::blocks_loaded();
    }
}
