<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Maintenance
{
    public function __construct(private readonly Bridge_Client $bridge) {}

    public function guard(): void
    {
        if (
            'staging' !== wp_get_environment_type() ||
            'true' !== getenv('KEYRANO_STAGING_STOREFRONT_CONTROL') ||
            (defined('WP_CLI') && WP_CLI) ||
            wp_doing_cron()
        ) {
            return;
        }

        if (! defined('DONOTCACHEPAGE')) {
            define('DONOTCACHEPAGE', true);
        }
        if ($this->bridge->storefront_available()) {
            return;
        }

        status_header(503);
        nocache_headers();
        header('Retry-After: 300');
        header('Content-Type: text/html; charset=UTF-8');
        if ('HEAD' !== ($_SERVER['REQUEST_METHOD'] ?? 'GET')) {
            require dirname(__DIR__) . '/templates/storefront-maintenance.php';
        }
        exit;
    }
}
