<?php

use KeyRaNo\Storefront\Kinguin_Preview;
use KeyRaNo\Storefront\Storefront;

defined('ABSPATH') || exit;
$facets = $view['facets'] ?? [];
$detail = $detail ?? null;
$not_found = $not_found ?? false;
$fallback = plugins_url('assets/keyrano-logo.png', KEYRANO_PLUGIN_FILE);
?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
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
            <h1><?php esc_html_e('Kinguin Sandbox', 'keycore-platform'); ?></h1>
            <p><?php echo esc_html($not_found
                ? __('Dieser Sandbox-Eintrag ist nicht verfügbar.', 'keycore-platform')
                : __('Der Sandbox-Katalog ist derzeit nicht verfügbar.', 'keycore-platform')); ?></p>
            <p><a href="<?php echo esc_url(Kinguin_Preview::url()); ?>"><?php esc_html_e('Zur Vorschau', 'keycore-platform'); ?></a></p>
        <?php else : ?>
            <h1><?php esc_html_e('Kinguin Sandbox', 'keycore-platform'); ?></h1>
            <div class="keyrano-preview__layout">
                <nav aria-label="<?php esc_attr_e('Kinguin-Vorschau filtern', 'keycore-platform'); ?>">
                    <a href="<?php echo esc_url(Kinguin_Preview::url()); ?>"<?php echo 'all' === $view['filter'] ? ' aria-current="page"' : ''; ?>>
                        <?php esc_html_e('Alle Deutschland-Treffer', 'keycore-platform'); ?>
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
                <section aria-labelledby="keyrano-preview-results">
                    <h2 id="keyrano-preview-results"><?php echo esc_html($facets[$view['filter']]['label'] ?? __('Deutschland-Treffer', 'keycore-platform')); ?> <span>(<?php echo count($view['products']); ?>)</span></h2>
                    <?php if ([] === $view['products']) : ?>
                        <p><?php esc_html_e('Keine Treffer für diese Auswahl.', 'keycore-platform'); ?></p>
                    <?php else : ?>
                        <ul class="keyrano-preview__results">
                            <?php foreach ($view['products'] as $product) : ?>
                                <?php $verified = 'VERIFIED' === $product['verification']; ?>
                                <li>
                                    <a class="keyrano-preview__product-link" href="<?php echo esc_url(Kinguin_Preview::url($view['filter'], $product['previewId'])); ?>">
                                        <span class="keyrano-preview__product-image<?php echo null === $product['thumbnail'] ? ' is-fallback' : ''; ?>">
                                            <img src="<?php echo esc_url($product['thumbnail'] ?? $fallback); ?>" width="320" height="180" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
                                            <?php if (null === $product['thumbnail']) : ?>
                                                <small><?php esc_html_e('Kein Produktbild verfügbar', 'keycore-platform'); ?></small>
                                            <?php endif; ?>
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
