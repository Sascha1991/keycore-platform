<?php

use KeyRaNo\Storefront\Kinguin_Preview;

defined('ABSPATH') || exit;
$product = $detail['product'];
$verified = 'VERIFIED' === $product['verification'];
$back = is_string($filter ?? null) ? $filter : 'all';
?>
<nav class="keyrano-preview__crumbs" aria-label="<?php esc_attr_e('Katalogpfad', 'keycore-platform'); ?>">
    <a href="<?php echo esc_url(Kinguin_Preview::url($back)); ?>"><?php esc_html_e('Zurück zur Produktauswahl', 'keycore-platform'); ?></a>
</nav>
<h1><?php echo esc_html($product['title']); ?></h1>
<div class="keyrano-preview__detail">
    <section aria-label="<?php esc_attr_e('Produktbilder', 'keycore-platform'); ?>">
        <div class="keyrano-preview__cover<?php echo null === $detail['image'] ? ' is-fallback' : ''; ?>">
            <img src="<?php echo esc_url($detail['image'] ?? $fallback); ?>" width="800" height="450" alt="<?php echo esc_attr(null !== $detail['image'] ? $product['title'] : ''); ?>" decoding="async" referrerpolicy="no-referrer">
            <?php if (null === $detail['image']) : ?>
                <small><?php esc_html_e('Kein Produktbild verfügbar', 'keycore-platform'); ?></small>
            <?php endif; ?>
        </div>
        <?php if ([] !== $detail['gallery']) : ?>
            <ul class="keyrano-preview__gallery">
                <?php foreach ($detail['gallery'] as $index => $image) : ?>
                    <?php $label = sprintf(__('Screenshot %d öffnen', 'keycore-platform'), $index + 1); ?>
                    <li><a href="<?php echo esc_url($image); ?>" target="_blank" rel="noopener noreferrer" aria-label="<?php echo esc_attr($label); ?>">
                        <img src="<?php echo esc_url($image); ?>" width="144" height="81" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
                    </a></li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>
    </section>
    <section class="keyrano-preview__facts" aria-label="<?php esc_attr_e('Produktdaten', 'keycore-platform'); ?>">
        <span class="keyrano-preview__badge<?php echo $verified ? ' is-confirmed' : ''; ?>"><?php echo esc_html($verified
            ? __('Deutschland bestätigt', 'keycore-platform')
            : __('EU-/Global-Titelhinweis', 'keycore-platform')); ?></span>
        <?php if ([] !== $detail['facets']) : ?>
            <ul class="keyrano-preview__product-tags">
                <?php foreach ($detail['facets'] as $facet) : ?>
                    <li><a href="<?php echo esc_url(Kinguin_Preview::url($facet['slug'])); ?>"><?php echo esc_html($facet['label']); ?></a></li>
                <?php endforeach; ?>
            </ul>
        <?php endif; ?>
        <?php if ([] !== $detail['facts'] || null !== $detail['release_date']) : ?>
            <dl>
                <?php foreach ($detail['facts'] as $label => $value) : ?>
                    <div><dt><?php echo esc_html($label); ?></dt><dd><?php echo esc_html($value); ?></dd></div>
                <?php endforeach; ?>
                <?php if (null !== $detail['release_date']) : ?>
                    <div class="keyrano-preview__release-date">
                        <dt><?php esc_html_e('Erscheinungsdatum', 'keycore-platform'); ?></dt>
                        <dd><time datetime="<?php echo esc_attr($detail['release_date']['iso']); ?>"><?php echo esc_html($detail['release_date']['label']); ?></time></dd>
                    </div>
                <?php endif; ?>
            </dl>
        <?php endif; ?>
    </section>
</div>
<section class="keyrano-preview__description">
    <h2><?php esc_html_e('Beschreibung', 'keycore-platform'); ?></h2>
    <?php if ('' === $detail['description']) : ?>
        <p><?php esc_html_e('Für diesen Artikel liegt noch keine deutsche Beschreibung vor.', 'keycore-platform'); ?></p>
    <?php else : ?>
        <?php echo wpautop(esc_html($detail['description'])); ?>
    <?php endif; ?>
</section>
