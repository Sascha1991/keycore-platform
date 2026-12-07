<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Kinguin_Preview
{
    private const QUERY = 'keyrano_kinguin_preview';
    private const PRODUCT = 'keyrano_kinguin_product';

    public function __construct(private readonly Bridge_Client $bridge) {}

    public static function requested(): bool
    {
        return 'staging' === wp_get_environment_type()
            && isset($_GET[self::QUERY])
            && in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)
            && ! is_admin();
    }

    public static function url(string $slug = 'all', ?string $product = null): string
    {
        $url = add_query_arg(self::QUERY, $slug, home_url('/'));
        return null === $product ? $url : add_query_arg(self::PRODUCT, $product, $url);
    }

    public static function groups(): array
    {
        return [
            'CATEGORY' => __('Kategorien', 'keycore-platform'),
            'PLATFORM' => __('Plattformen', 'keycore-platform'),
        ];
    }

    public static function menu_facets(): array
    {
        $payload = (new Bridge_Client())->kinguin_sandbox_menu();
        return 200 === ($payload['_httpStatus'] ?? null) && 'OK' === ($payload['status'] ?? null)
            ? (self::facets($payload['facets'] ?? null) ?? [])
            : [];
    }

    public function maybe_render(): void
    {
        if (! self::requested()) {
            return;
        }

        $filter = $_GET[self::QUERY];
        $requested_id = $_GET[self::PRODUCT] ?? null;
        $valid = is_string($filter) && 1 === preg_match('/^[a-z0-9][a-z0-9-]{0,95}$/D', $filter)
            && (null === $requested_id || self::valid_product_id($requested_id));
        $payload = $valid ? $this->bridge->kinguin_sandbox_preview($requested_id) : null;
        $view = $valid && null === $requested_id ? self::view($payload, $filter) : null;
        $detail = $valid && null !== $requested_id ? self::detail($payload, $requested_id) : null;
        $not_found = ! $valid || 404 === ($payload['_httpStatus'] ?? null) || 404 === ($view['status'] ?? null);
        status_header($not_found ? 404 : ($view['status'] ?? (null !== $detail ? 200 : 503)));
        nocache_headers();
        header('X-Robots-Tag: noindex, nofollow, noarchive');

        if ('HEAD' !== ($_SERVER['REQUEST_METHOD'] ?? 'GET')) {
            remove_action('wp_head', '_wp_render_title_tag', 1);
            require dirname(__DIR__) . '/templates/kinguin-preview.php';
        }
        exit;
    }

    public static function page_heading(?array $view, ?array $detail, bool $not_found): string
    {
        if ($not_found) {
            return __('Auswahl nicht verfügbar', 'keycore-platform');
        }
        if (null !== $detail) {
            return $detail['product']['title'];
        }
        if ('all' === ($view['filter'] ?? null)) {
            return __('Alle Produkte', 'keycore-platform');
        }
        $facet = $view['facets'][$view['filter'] ?? ''] ?? null;
        return null === $facet ? __('Produkte', 'keycore-platform') : Product_Menu::facet_title($facet);
    }

    public static function view(?array $payload, string $filter): ?array
    {
        if (
            200 !== ($payload['_httpStatus'] ?? null) ||
            'OK' !== ($payload['status'] ?? null) ||
            ! is_array($payload['products'] ?? null) ||
            null === ($facets = self::facets($payload['facets'] ?? null))
        ) {
            return null;
        }

        $products = [];
        $thumbnails = is_array($payload['thumbnails'] ?? null) ? $payload['thumbnails'] : [];
        $alternatives = is_array($payload['imageAlternatives'] ?? null) ? $payload['imageAlternatives'] : [];
        foreach ($payload['products'] as $entry) {
            if (! self::valid_product($entry)) {
                return null;
            }
            if ('all' === $filter || in_array($filter, $entry['tags'], true)) {
                $id = $entry['previewId'];
                $additional = is_array($alternatives[$id] ?? null) ? array_slice($alternatives[$id], 0, 2) : [];
                $entry['images'] = self::product_images([$thumbnails[$id] ?? null, ...$additional]);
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

    public static function detail(?array $payload, string $requested_id): ?array
    {
        if (
            200 !== ($payload['_httpStatus'] ?? null) ||
            'OK' !== ($payload['status'] ?? null) ||
            ! self::valid_product($payload['product'] ?? null) ||
            $payload['product']['previewId'] !== $requested_id ||
            ! is_array($payload['media'] ?? null) ||
            null === ($facets = self::facets($payload['facets'] ?? null))
        ) {
            return null;
        }
        $media = $payload['media'];
        $gallery = is_array($media['gallery'] ?? null)
            ? array_values(array_filter(array_map([self::class, 'image_url'], $media['gallery'])))
            : [];
        $translated = true === ($media['translated'] ?? null);
        $description = $translated && is_string($media['description'] ?? null) ? trim($media['description']) : '';
        $date = is_string($media['releaseDate'] ?? null) && 1 === preg_match('/^\d{4}-\d{2}-\d{2}$/D', $media['releaseDate'])
            ? strtotime($media['releaseDate'] . 'T12:00:00Z')
            : false;
        return [
            'product' => $payload['product'],
            'facets' => $facets,
            'images' => self::product_images([$media['cover'] ?? null, $media['thumbnail'] ?? null, $gallery[0] ?? null]),
            'gallery' => $gallery,
            'description' => $description,
            'translated' => $translated,
            'release_date' => false === $date ? null : [
                'iso' => $media['releaseDate'],
                'label' => wp_date('d.m.Y', $date),
            ],
            'facts' => array_filter([
                __('Entwickler', 'keycore-platform') => self::label_list($media['developers'] ?? null),
                __('Herausgeber', 'keycore-platform') => self::label_list($media['publishers'] ?? null),
                __('Sprachen', 'keycore-platform') => $translated ? self::label_list($media['languages'] ?? null) : '',
            ]),
        ];
    }

    private static function facets(mixed $value): ?array
    {
        if (! is_array($value)) {
            return null;
        }
        $facets = [];
        foreach ($value as $entry) {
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

        return $facets;
    }

    private static function valid_product_id(mixed $value): bool
    {
        return is_string($value) && 1 === preg_match('/^[a-f0-9]{24}$/D', $value);
    }

    private static function valid_product(mixed $value): bool
    {
        return is_array($value) && is_string($value['title'] ?? null)
            && self::valid_product_id($value['previewId'] ?? null) && is_array($value['tags'] ?? null)
            && in_array($value['verification'] ?? null, ['VERIFIED', 'TITLE_HINT'], true);
    }

    private static function image_url(mixed $value): ?string
    {
        if (! is_string($value) || strlen($value) > 700) {
            return null;
        }
        $parts = parse_url($value);
        return is_array($parts) && 'https' === ($parts['scheme'] ?? null)
            && in_array($parts['host'] ?? null, ['cdns.kinguin.net', 'static.kinguin.net'], true)
            && 1 === preg_match('/\.(?:png|jpe?g|webp|avif)$/iD', $parts['path'] ?? '')
            && ! isset($parts['port']) && ! isset($parts['user']) && ! isset($parts['pass'])
            && ! isset($parts['fragment']) && ! isset($parts['query'])
            ? $value : null;
    }

    private static function product_images(array $candidates): array
    {
        return array_values(array_unique(array_filter(array_map([self::class, 'image_url'], $candidates))));
    }

    private static function label_list(mixed $value): string
    {
        return is_array($value) ? implode(', ', array_filter($value, 'is_string')) : '';
    }
}
