<?php

use KeyRaNo\Storefront\Kinguin_Preview;
use KeyRaNo\Storefront\Storefront;

defined('ABSPATH') || exit;
$facets = $view['facets'] ?? [];
$detail = $detail ?? null;
$not_found = $not_found ?? false;
$heading = Kinguin_Preview::page_heading($view, $detail, $not_found);
$fallback = plugins_url('assets/keyrano-logo.png', KEYRANO_PLUGIN_FILE);
$render_artwork = static function (array $images, int $width, int $height, string $alt = '', bool $lazy = false) use ($fallback): void {
    $has_image = [] !== $images;
    ?>
    <img src="<?php echo esc_url($images[0] ?? $fallback); ?>" width="<?php echo $width; ?>" height="<?php echo $height; ?>"
        alt="<?php echo esc_attr($has_image ? $alt : ''); ?>"<?php echo $lazy ? ' loading="lazy"' : ''; ?> decoding="async" referrerpolicy="no-referrer"
        <?php if ($has_image) : ?>data-keyrano-image-fallback="<?php echo esc_url($fallback); ?>" data-keyrano-image-alternatives="<?php echo esc_attr((string) json_encode(array_slice($images, 1))); ?>"<?php endif; ?>>
    <small<?php echo $has_image ? ' hidden' : ''; ?>><?php esc_html_e('Produktbild derzeit nicht verfügbar', 'keycore-platform'); ?></small>
    <?php
};
?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title><?php echo esc_html($heading . ' | KeyRaNo'); ?></title>
    <?php wp_head(); ?>
</head>
<body <?php body_class('keyrano-preview-page'); ?>>
<?php wp_body_open(); ?>
<div class="wp-site-blocks">
    <?php echo Storefront::header('', ['attrs' => ['tagName' => 'header']], $view['facets'] ?? null); ?>
    <main class="keyrano-preview">
        <p class="keyrano-preview__flag"><?php esc_html_e('Staging-Vorschau · Nicht kaufbar', 'keycore-platform'); ?></p>
        <?php if (null !== $detail) : ?>
            <?php require __DIR__ . '/kinguin-preview-product.php'; ?>
        <?php elseif (null === $view || $not_found) : ?>
            <h1><?php echo esc_html($heading); ?></h1>
            <p><?php echo esc_html($not_found
                ? __('Diese Auswahl konnte nicht gefunden werden.', 'keycore-platform')
                : __('Die Produkte können gerade nicht geladen werden.', 'keycore-platform')); ?></p>
            <p><a href="<?php echo esc_url(Kinguin_Preview::url()); ?>"><?php esc_html_e('Alle Produkte ansehen', 'keycore-platform'); ?></a></p>
        <?php else : ?>
            <h1 id="keyrano-preview-heading"><?php echo esc_html($heading); ?></h1>
            <div class="keyrano-preview__layout">
                <nav aria-label="<?php esc_attr_e('Produkte filtern', 'keycore-platform'); ?>">
                    <a href="<?php echo esc_url(Kinguin_Preview::url()); ?>"<?php echo 'all' === $view['filter'] ? ' aria-current="page"' : ''; ?>>
                        <?php esc_html_e('Alle Produkte', 'keycore-platform'); ?>
                        <span><?php echo (int) $view['total']; ?></span>
                    </a>
                    <?php foreach (Kinguin_Preview::groups() as $group => $label) : ?>
                        <?php $entries = array_filter($facets, static fn (array $facet): bool => $facet['group'] === $group); ?>
                        <?php if ([] === $entries) { continue; } ?>
                        <h2><?php echo esc_html($label); ?></h2>
                        <ul>
                            <?php foreach ($entries as $facet) : ?>
                                <li>
                                    <a href="<?php echo esc_url(Kinguin_Preview::url($facet['slug'])); ?>"<?php echo $view['filter'] === $facet['slug'] ? ' aria-current="page"' : ''; ?>>
                                        <?php echo esc_html($facet['label']); ?>
                                        <span><?php echo (int) $facet['count']; ?></span>
                                    </a>
                                </li>
                            <?php endforeach; ?>
                        </ul>
                    <?php endforeach; ?>
                </nav>
                <section aria-labelledby="keyrano-preview-heading">
                    <?php $count = count($view['products']); ?>
                    <p class="keyrano-preview__count"><?php echo esc_html(sprintf(_n('%d Produkt', '%d Produkte', $count, 'keycore-platform'), $count)); ?></p>
                    <?php if ([] === $view['products']) : ?>
                        <p><?php esc_html_e('Keine Treffer für diese Auswahl.', 'keycore-platform'); ?></p>
                    <?php else : ?>
                        <ul class="keyrano-preview__results">
                            <?php foreach ($view['products'] as $product) : ?>
                                <?php $verified = 'VERIFIED' === $product['verification']; ?>
                                <li>
                                    <a class="keyrano-preview__product-link" href="<?php echo esc_url(Kinguin_Preview::url($view['filter'], $product['previewId'])); ?>">
                                        <span class="keyrano-preview__product-image<?php echo [] === $product['images'] ? ' is-fallback' : ''; ?>">
                                            <?php $render_artwork($product['images'], 320, 180, lazy: true); ?>
                                        </span>
                                        <strong><?php echo esc_html($product['title']); ?></strong>
                                    </a>
                                    <span class="keyrano-preview__badge<?php echo $verified ? ' is-confirmed' : ''; ?>"><?php echo esc_html($verified
                                        ? __('Deutschland bestätigt', 'keycore-platform')
                                        : __('EU-/Global-Titelhinweis', 'keycore-platform')); ?></span>
                                </li>
                            <?php endforeach; ?>
                        </ul>
                    <?php endif; ?>
                </section>
            </div>
        <?php endif; ?>
    </main>
    <?php echo do_blocks('<!-- wp:template-part {"slug":"footer","tagName":"footer"} /-->'); ?>
    <?php if (true === ($detail['translated'] ?? false)) : ?>
        <p class="keyrano-preview__translation-credit"><?php esc_html_e('Übersetzungen mit DeepL', 'keycore-platform'); ?></p>
    <?php endif; ?>
</div>
<?php wp_footer(); ?>
</body>
</html>
