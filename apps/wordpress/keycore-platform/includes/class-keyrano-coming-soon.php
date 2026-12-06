<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Coming_Soon
{
    public const OPTION = 'keyrano_coming_soon_enabled';
    public const PREVIEW_CAPABILITY = 'keyrano_preview_shop';
    public const RELEASE_DATE = '2026-12-24';
    private const RELEASE_TIME_ZONE = 'Europe/Berlin';
    private const SETTINGS_GROUP = 'keyrano_coming_soon';

    public static function register(): void
    {
        add_action('admin_init', [self::class, 'register_setting']);
        add_action('admin_init', [self::class, 'guard_shop_ajax'], 0);
        add_action('admin_menu', [self::class, 'register_settings_page']);
        add_action('init', [self::class, 'prevent_page_cache'], 1);
        add_action('wp_loaded', [self::class, 'protect_early_shop_actions'], 0);
        add_action('wp', [self::class, 'guard'], 0);
        add_filter('rest_pre_dispatch', [self::class, 'guard_store_api'], 0, 3);
    }

    public static function enabled(): bool
    {
        return '1' === self::sanitize_enabled(get_option(self::OPTION, '0'));
    }

    public static function sanitize_enabled(mixed $value): string
    {
        return in_array($value, ['1', 1, true], true) ? '1' : '0';
    }

    public static function can_preview(): bool
    {
        return current_user_can('manage_options') || current_user_can(self::PREVIEW_CAPABILITY);
    }

    public static function release(): \DateTimeImmutable
    {
        return new \DateTimeImmutable(self::RELEASE_DATE, new \DateTimeZone(self::RELEASE_TIME_ZONE));
    }

    public static function register_setting(): void
    {
        register_setting(self::SETTINGS_GROUP, self::OPTION, [
            'type' => 'string',
            'default' => '0',
            'sanitize_callback' => [self::class, 'sanitize_enabled'],
            'show_in_rest' => false,
        ]);
    }

    public static function register_settings_page(): void
    {
        add_options_page(
            __('KeyRaNo Coming soon', 'keycore-platform'),
            __('KeyRaNo Coming soon', 'keycore-platform'),
            'manage_options',
            'keyrano-coming-soon',
            [self::class, 'render_settings_page']
        );
    }

    public static function render_settings_page(): void
    {
        if (! current_user_can('manage_options')) {
            wp_die(esc_html__('Keine Berechtigung.', 'keycore-platform'), '', ['response' => 403]);
        }
        ?>
        <div class="wrap">
            <h1><?php esc_html_e('KeyRaNo Coming soon', 'keycore-platform'); ?></h1>
            <form method="post" action="options.php">
                <?php settings_fields(self::SETTINGS_GROUP); ?>
                <p>
                    <label>
                        <input type="hidden" name="<?php echo esc_attr(self::OPTION); ?>" value="0">
                        <input type="checkbox" name="<?php echo esc_attr(self::OPTION); ?>" value="1"<?php checked(self::enabled()); ?>>
                        <?php esc_html_e('Coming-soon-Modus aktivieren', 'keycore-platform'); ?>
                    </label>
                </p>
                <?php submit_button(); ?>
            </form>
        </div>
        <?php
    }

    public static function prevent_page_cache(): void
    {
        if (self::enabled() && ! self::system_request() && ! defined('DONOTCACHEPAGE')) {
            define('DONOTCACHEPAGE', true);
        }
    }

    public static function protect_early_shop_actions(): void
    {
        if (! self::enabled() || self::system_request() || self::can_preview()) {
            return;
        }
        // WooCommerce processes these browser forms on wp_loaded, before WordPress renders a page.
        foreach ([
            'checkout_action',
            'cancel_order',
            'update_cart_action',
            'add_to_cart_action',
            'process_registration',
        ] as $handler) {
            remove_action('wp_loaded', ['WC_Form_Handler', $handler], 20);
        }
    }

    public static function guard_store_api(mixed $result, \WP_REST_Server $server, \WP_REST_Request $request): mixed
    {
        if (! self::enabled() || self::system_request() || self::can_preview()) {
            return $result;
        }
        $route = strtolower($request->get_route());
        $store = '/wc/store' === $route || str_starts_with($route, '/wc/store/');
        $public_content = ('/oembed/1.0/embed' === $route || 1 === preg_match(
            '~^/wp/v2/(?:pages|posts|search|media|product|product_cat)(?:/|$)~D',
            $route
        ))
            && ! current_user_can('edit_posts');
        if ($store || $public_content) {
            nocache_headers();
            return new \WP_Error(
                'keyrano_coming_soon',
                __('Der Shop ist noch nicht freigeschaltet.', 'keycore-platform'),
                ['status' => 503]
            );
        }
        return $result;
    }

    public static function guard_shop_ajax(): void
    {
        $action = $_REQUEST['action'] ?? '';
        if (
            self::enabled() && wp_doing_ajax() && ! self::can_preview()
            && is_string($action) && str_starts_with($action, 'woocommerce_')
        ) {
            nocache_headers();
            wp_send_json_error(['code' => 'keyrano_coming_soon'], 503);
        }
    }

    public static function guard(): void
    {
        if (! self::enabled() || self::system_request()) {
            return;
        }

        nocache_headers();
        header('X-Robots-Tag: noindex, nofollow', true);
        if (self::can_preview()) {
            return;
        }

        // This runs before front-office payment actions on wp and before template_redirect.
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        $shop_action = isset($_GET['wc-ajax']) || isset($_GET['add-to-cart'])
            || isset($_GET['remove_item']) || isset($_GET['cancel_order']);
        // The deploy monitor checks the homepage and account URL for a readable page.
        $page_read = in_array($method, ['GET', 'HEAD'], true) && ! $shop_action;
        status_header($page_read ? 200 : 503);
        if (! $page_read) {
            header('Retry-After: 3600');
        }
        header('Content-Type: text/html; charset=UTF-8');
        if ('HEAD' !== $method) {
            require dirname(__DIR__) . '/templates/storefront-coming-soon.php';
        }
        exit;
    }

    private static function system_request(): bool
    {
        return is_admin() || wp_doing_cron() || (defined('WP_CLI') && WP_CLI);
    }
}
