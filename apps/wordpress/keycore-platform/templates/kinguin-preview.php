<?php

use KeyRaNo\Storefront\Kinguin_Preview;
use KeyRaNo\Storefront\Storefront;

defined('ABSPATH') || exit;
$facets = $view['facets'] ?? [];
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
    <?php echo Storefront::header('', ['attrs' => ['tagName' => 'header']], $facets); ?>
    <main class="keyrano-preview">
        <p class="keyrano-preview__flag"><?php esc_html_e('Staging-Vorschau · Nicht kaufbar', 'keycore-platform'); ?></p>
        <h1><?php esc_html_e('Kinguin Sandbox', 'keycore-platform'); ?></h1>
        <?php if (null === $view) : ?>
            <p><?php esc_html_e('Die Vorschau ist derzeit nicht verfügbar.', 'keycore-platform'); ?></p>
            <p><a href="<?php echo esc_url(Kinguin_Preview::url()); ?>"><?php esc_html_e('Zur Vorschau', 'keycore-platform'); ?></a></p>
        <?php else : ?>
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
                                    <strong><?php echo esc_html($product['title']); ?></strong>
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
</div>
<?php wp_footer(); ?>
</body>
</html>
