<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Storefront
{
    public static function header(string $content, array $block, ?array $preview_facets = null): string
    {
        $attributes = $block['attrs'] ?? [];
        if (
            is_admin() || ! function_exists('wc_get_page_permalink') ||
            ('header' !== ($attributes['tagName'] ?? '') && 'header' !== ($attributes['slug'] ?? ''))
        ) {
            return $content;
        }

        $shop_url = self::shop_url();
        $catalog_url = (is_shop() && ! is_search() ? '' : $shop_url) . '#keyrano-katalog';
        $categories = self::categories();
        $sandbox = 'staging' === wp_get_environment_type();
        $preview_facets ??= $sandbox ? Kinguin_Preview::menu_facets() : [];
        $query = is_search() && 'product' === get_query_var('post_type') ? get_search_query(false) : '';
        $account_url = wc_get_page_permalink('myaccount');
        $cart_url = wc_get_cart_url();
        $logo_id = (int) (get_option('site_logo') ?: get_theme_mod('custom_logo'));
        $logo = $logo_id > 0 ? wp_get_attachment_image($logo_id, 'medium', false, [
            'class' => 'keyrano-brand__image',
            'alt' => 'KeyRaNo',
            'loading' => 'eager',
        ]) : '';

        ob_start();
        ?>
        <header class="keyrano-site-header">
            <div class="keyrano-site-header__inner">
                <a class="keyrano-brand" href="<?php echo esc_url(home_url('/')); ?>" aria-label="<?php esc_attr_e('KeyRaNo Startseite', 'keycore-platform'); ?>">
                    <?php if ('' !== $logo) : ?>
                        <?php echo $logo; // Generated and escaped by WordPress. ?>
                    <?php else : ?>
                        <img class="keyrano-brand__image" src="<?php echo esc_url(plugins_url('assets/keyrano-logo.png', KEYRANO_PLUGIN_FILE)); ?>" width="251" height="141" alt="KeyRaNo" fetchpriority="high">
                    <?php endif; ?>
                </a>
                <form class="keyrano-catalog-search" role="search" method="get" action="<?php echo esc_url(home_url('/')); ?>">
                    <label class="screen-reader-text" for="keyrano-catalog-query"><?php esc_html_e('Produktsuche', 'keycore-platform'); ?></label>
                    <div class="keyrano-catalog-search__controls">
                        <input type="hidden" name="post_type" value="product">
                        <input type="search" id="keyrano-catalog-query" name="s" value="<?php echo esc_attr($query); ?>" placeholder="<?php esc_attr_e('Produkte suchen', 'keycore-platform'); ?>" required>
                        <button type="submit" aria-label="<?php esc_attr_e('Suchen', 'keycore-platform'); ?>">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16 16 4 4"/></svg>
                        </button>
                    </div>
                </form>
                <nav class="keyrano-header-actions" aria-label="<?php esc_attr_e('Konto und Einkauf', 'keycore-platform'); ?>">
                    <a href="<?php echo esc_url($account_url); ?>" aria-label="<?php esc_attr_e('Mein Konto', 'keycore-platform'); ?>"<?php echo is_account_page() ? ' aria-current="page"' : ''; ?>>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                        <span><?php esc_html_e('Mein Konto', 'keycore-platform'); ?></span>
                    </a>
                    <a href="<?php echo esc_url($cart_url); ?>" aria-label="<?php esc_attr_e('Warenkorb', 'keycore-platform'); ?>"<?php echo is_cart() ? ' aria-current="page"' : ''; ?>>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2 3h2l2.7 12.4a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 2-1.6L22 7H5"/></svg>
                        <span><?php esc_html_e('Warenkorb', 'keycore-platform'); ?></span>
                    </a>
                </nav>
            </div>
            <div class="keyrano-shop-bar">
                <nav class="keyrano-shop-nav" aria-label="<?php esc_attr_e('Shop-Navigation', 'keycore-platform'); ?>">
                    <?php $menu_categories = $sandbox ? [...$categories, self::preview_category($preview_facets)] : $categories; ?>
                    <?php require KEYRANO_PLUGIN_DIR . '/templates/storefront-product-menu.php'; ?>
                    <div class="keyrano-category-links">
                        <a href="<?php echo esc_url($catalog_url); ?>"><?php esc_html_e('Alle Produkte', 'keycore-platform'); ?></a>
                        <?php foreach (array_slice($categories, 0, 5) as $category) : ?>
                            <a href="<?php echo esc_url($category['url']); ?>"<?php echo $category['current'] ? ' aria-current="page"' : ''; ?>><?php echo esc_html($category['name']); ?></a>
                        <?php endforeach; ?>
                    </div>
                </nav>
            </div>
        </header>
        <?php
        return (string) ob_get_clean();
    }

    public static function catalog_heading(string $content, array $block): string
    {
        if (
            is_admin() || ! function_exists('is_shop') ||
            (! is_shop() && ! is_product_taxonomy() && ! (is_search() && 'product' === get_query_var('post_type'))) ||
            1 !== ($block['attrs']['level'] ?? 1)
        ) {
            return $content;
        }

        $browsing_all = ! is_search() && ! is_product_taxonomy();
        $heading = is_search()
            ? __('Suchergebnisse', 'keycore-platform')
            : ($browsing_all ? __('Games & digitale Keys', 'keycore-platform') : single_term_title('', false));

        ob_start();
        ?>
        <?php if ($browsing_all && is_front_page() && ! is_paged()) : ?>
            <div class="keyrano-market-banner alignwide">
                <img src="<?php echo esc_url(plugins_url('assets/keyrano-hero.webp', KEYRANO_PLUGIN_FILE)); ?>" width="1680" height="941" alt="" fetchpriority="high">
            </div>
        <?php endif; ?>
        <div class="keyrano-catalog-intro alignwide" id="keyrano-katalog">
            <div class="keyrano-catalog-intro__copy">
                <h1><?php echo esc_html($heading); ?></h1>
                <?php if ($browsing_all) : ?>
                    <p><?php esc_html_e('Digitale Spiele und Produktschlüssel entdecken.', 'keycore-platform'); ?></p>
                <?php else : ?>
                    <a class="keyrano-catalog-reset" href="<?php echo esc_url(self::shop_url()); ?>"><?php esc_html_e('Alle Produkte ansehen', 'keycore-platform'); ?></a>
                <?php endif; ?>
            </div>
        </div>
        <?php
        return (string) ob_get_clean();
    }

    public static function cart_layout(string $content): string
    {
        return '' !== trim($content) && ! is_admin() && is_cart()
            ? self::purchase_steps(false) . $content
            : $content;
    }

    public static function product_term_labels(array $block): array
    {
        if ('core/post-terms' !== ($block['blockName'] ?? '') || ! function_exists('is_product') || ! is_product()) {
            return $block;
        }

        $term = $block['attrs']['term'] ?? '';
        $prefix = $block['attrs']['prefix'] ?? '';
        if ('product_cat' === $term && 'Category: ' === $prefix) {
            $block['attrs']['prefix'] = __('Kategorie:', 'keycore-platform') . ' ';
        } elseif ('product_tag' === $term && 'Tags: ' === $prefix) {
            $block['attrs']['prefix'] = __('Schlagwörter:', 'keycore-platform') . ' ';
        }

        return $block;
    }

    public static function checkout_layout(string $content): string
    {
        if ('' === trim($content) || is_admin() || ! is_checkout() || is_wc_endpoint_url()) {
            return $content;
        }

        $notice = 'staging' === wp_get_environment_type()
            ? '<p class="keyrano-staging-checkout" role="note"><strong>' . esc_html__('Testzahlung', 'keycore-platform') . '</strong> ' .
                esc_html__('Es erfolgt keine echte Abbuchung oder Lieferantenbestellung.', 'keycore-platform') . '</p>'
            : '';

        return self::purchase_steps(true) . $notice . $content;
    }

    private static function purchase_steps(bool $checkout): string
    {
        ob_start();
        ?>
        <nav class="keyrano-purchase-steps alignwide" aria-label="<?php esc_attr_e('Kaufverlauf', 'keycore-platform'); ?>">
            <ol>
                <li><a href="<?php echo esc_url(self::shop_url() . '#keyrano-katalog'); ?>"><?php esc_html_e('Katalog', 'keycore-platform'); ?></a></li>
                <?php if ($checkout) : ?>
                    <li><a href="<?php echo esc_url(wc_get_cart_url()); ?>"><?php esc_html_e('Warenkorb', 'keycore-platform'); ?></a></li>
                    <li><span aria-current="step"><?php esc_html_e('Kasse', 'keycore-platform'); ?></span></li>
                <?php else : ?>
                    <li><span aria-current="step"><?php esc_html_e('Warenkorb', 'keycore-platform'); ?></span></li>
                    <li><span><?php esc_html_e('Kasse', 'keycore-platform'); ?></span></li>
                <?php endif; ?>
            </ol>
        </nav>
        <?php
        return (string) ob_get_clean();
    }

    private static function categories(): array
    {
        $terms = get_terms([
            'taxonomy' => 'product_cat',
            'hide_empty' => true,
            'hierarchical' => true,
            'exclude' => (int) get_option('default_product_cat'),
        ]);
        if (is_wp_error($terms)) {
            return [];
        }
        $nav_order = array_flip([
            'games', 'gutscheinkarten-prepaid', 'software', 'abonnements',
            'games-plattformen', 'games-plattformen-pc', 'games-plattformen-konsolen', 'games-plattformen-mobil',
            'games-plattformen-pc-steam', 'games-plattformen-pc-epic-games',
        ]);
        usort($terms, static fn (object $left, object $right): int =>
            ($nav_order[$left->slug] ?? PHP_INT_MAX) <=> ($nav_order[$right->slug] ?? PHP_INT_MAX)
        );
        $by_parent = [];
        foreach ($terms as $term) {
            $by_parent[(int) ($term->parent ?? 0)][] = $term;
        }
        $build = static function (int $parent) use (&$build, $by_parent): array {
            $items = [];
            foreach ($by_parent[$parent] ?? [] as $term) {
                $url = get_term_link($term);
                if (! is_string($url)) {
                    continue;
                }
                $id = (int) $term->term_id;
                $nested = $build($id);
                $current = is_tax('product_cat', $id);
                $items[] = [
                    'id' => (string) $id,
                    'term_id' => $id,
                    'url' => $url,
                    'name' => $term->name,
                    'current' => $current,
                    'active' => $current || in_array(true, array_column($nested, 'active'), true),
                    'children' => $nested,
                ];
            }
            return $items;
        };
        return $build(0);
    }

    private static function preview_category(array $facets): array
    {
        $sections = [];
        $all_url = Kinguin_Preview::url();
        foreach (Kinguin_Preview::groups() as $group => $label) {
            $entries = [];
            foreach ($facets as $facet) {
                if ($facet['group'] === $group) {
                    $entries[] = [
                        'url' => Kinguin_Preview::url($facet['slug']),
                        'name' => $facet['label'],
                        'count' => (int) $facet['count'],
                        'current' => false,
                        'children' => [],
                    ];
                }
            }
            if ([] !== $entries) {
                $sections[] = [
                    'id' => 'kinguin-' . strtolower($group),
                    'url' => $all_url,
                    'name' => $label,
                    'current' => false,
                    'active' => false,
                    'children' => $entries,
                ];
            }
        }
        return [
            'id' => 'kinguin-preview',
            'url' => $all_url,
            'name' => __('Kinguin-Vorschau', 'keycore-platform'),
            'current' => false,
            'active' => false,
            'children' => $sections,
            'preview' => true,
        ];
    }

    private static function shop_url(): string
    {
        return 'page' === get_option('show_on_front') && (int) get_option('page_on_front') === wc_get_page_id('shop')
            ? home_url('/')
            : wc_get_page_permalink('shop');
    }
}
