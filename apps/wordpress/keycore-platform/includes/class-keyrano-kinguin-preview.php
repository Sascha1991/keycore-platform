<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Kinguin_Preview
{
    private const QUERY = 'keyrano_kinguin_preview';

    public function __construct(private readonly Bridge_Client $bridge) {}

    public static function requested(): bool
    {
        return 'staging' === wp_get_environment_type()
            && isset($_GET[self::QUERY])
            && in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)
            && ! is_admin();
    }

    public static function url(string $slug = 'all'): string
    {
        return add_query_arg(self::QUERY, $slug, home_url('/'));
    }

    public static function groups(): array
    {
        return [
            'CATEGORY' => __('Kategorien', 'keycore-platform'),
            'PLATFORM' => __('Plattformen', 'keycore-platform'),
        ];
    }

    public function maybe_render(): void
    {
        if (! self::requested()) {
            return;
        }

        $filter = $_GET[self::QUERY];
        $valid = is_string($filter) && 1 === preg_match('/^[a-z0-9][a-z0-9-]{0,95}$/D', $filter);
        $view = $valid ? self::view($this->bridge->kinguin_sandbox_preview(), $filter) : null;
        status_header(! $valid ? 404 : ($view['status'] ?? 503));
        nocache_headers();
        header('X-Robots-Tag: noindex, nofollow, noarchive');

        if ('HEAD' !== ($_SERVER['REQUEST_METHOD'] ?? 'GET')) {
            add_filter('pre_get_document_title', static fn (): string => 'Kinguin-Vorschau – KeyRaNo');
            require dirname(__DIR__) . '/templates/kinguin-preview.php';
        }
        exit;
    }

    public static function view(?array $payload, string $filter): ?array
    {
        if (
            200 !== ($payload['_httpStatus'] ?? null) ||
            'OK' !== ($payload['status'] ?? null) ||
            ! is_array($payload['products'] ?? null) ||
            ! is_array($payload['facets'] ?? null)
        ) {
            return null;
        }

        $facets = [];
        foreach ($payload['facets'] as $entry) {
            if (
                ! is_array($entry) ||
                ! is_string($entry['slug'] ?? null) ||
                1 !== preg_match('/^[a-z0-9][a-z0-9-]{0,95}$/D', $entry['slug']) ||
                ! is_string($entry['label'] ?? null) ||
                ! in_array($entry['group'] ?? null, ['CATEGORY', 'PLATFORM'], true) ||
                ! is_int($entry['count'] ?? null) ||
                $entry['count'] < 1
            ) {
                return null;
            }
            $facets[$entry['slug']] = $entry;
        }

        $products = [];
        foreach ($payload['products'] as $entry) {
            if (
                ! is_array($entry) ||
                ! is_string($entry['title'] ?? null) ||
                ! in_array($entry['verification'] ?? null, ['VERIFIED', 'TITLE_HINT'], true) ||
                ! is_array($entry['tags'] ?? null)
            ) {
                return null;
            }
            if ('all' === $filter || in_array($filter, $entry['tags'], true)) {
                $products[] = $entry;
            }
        }

        return [
            'status' => 'all' === $filter || isset($facets[$filter]) ? 200 : 404,
            'facets' => $facets,
            'filter' => $filter,
            'products' => $products,
            'total' => count($payload['products']),
        ];
    }
}
