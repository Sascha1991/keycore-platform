<?php

defined('ABSPATH') || exit;

$selected_id = $menu_categories[0]['id'] ?? '';
foreach ($menu_categories as $category) {
    if ($category['active']) {
        $selected_id = $category['id'];
        break;
    }
}

$render_links = static function (array $items) use (&$render_links): void {
    $leaves = array_filter($items, static fn (array $item): bool => [] === $item['children']);
    if ([] !== $leaves) : ?>
        <ul class="keyrano-mega-tiles">
            <?php foreach ($leaves as $item) :
                $image_id = isset($item['term_id']) ? (int) get_term_meta($item['term_id'], 'thumbnail_id', true) : 0;
                $image = $image_id > 0 ? wp_get_attachment_image($image_id, 'thumbnail', false, ['alt' => '', 'loading' => 'lazy']) : '';
                ?>
                <li>
                    <a class="keyrano-mega-tile" href="<?php echo esc_url($item['url']); ?>"<?php echo $item['current'] ? ' aria-current="page"' : ''; ?>>
                        <span class="keyrano-mega-mark" aria-hidden="true">
                            <?php if ('' !== $image) : ?>
                                <?php echo $image; // Generated and escaped by WordPress. ?>
                            <?php else : ?>
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 10h16m-10 5h4"/></svg>
                            <?php endif; ?>
                        </span>
                        <span><?php echo esc_html($item['name']); ?></span>
                    </a>
                </li>
            <?php endforeach; ?>
        </ul>
    <?php endif;
    foreach ($items as $item) :
        if ([] === $item['children']) { continue; }
        ?>
        <div class="keyrano-mega-group">
            <h3>
                <?php if ('' !== $item['url']) : ?>
                    <a href="<?php echo esc_url($item['url']); ?>"<?php echo $item['current'] ? ' aria-current="page"' : ''; ?>><?php echo esc_html($item['name']); ?></a>
                <?php else : ?>
                    <?php echo esc_html($item['name']); ?>
                <?php endif; ?>
            </h3>
            <?php $render_links($item['children']); ?>
        </div>
    <?php endforeach;
};
?>
<details class="keyrano-product-menu">
    <summary>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
        <?php esc_html_e('Produkte', 'keycore-platform'); ?>
        <svg class="keyrano-menu-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </summary>
    <div class="keyrano-mega-menu" data-mega-level="root">
        <ul class="keyrano-mega-roots" aria-label="<?php esc_attr_e('Hauptkategorien', 'keycore-platform'); ?>">
            <?php if ([] === $menu_categories) : ?>
                <li><a href="<?php echo esc_url($catalog_url); ?>"><?php esc_html_e('Alle Produkte', 'keycore-platform'); ?></a></li>
            <?php endif; ?>
            <?php foreach ($menu_categories as $category) : ?>
                <li>
                    <a href="<?php echo esc_url($category['url'] ?: '#keyrano-menu-category-' . $category['id']); ?>" data-mega-root="<?php echo esc_attr($category['id']); ?>"<?php echo [] === $category['children'] ? ' data-mega-leaf' : ''; ?><?php echo $category['current'] ? ' aria-current="page"' : ''; ?>>
                        <?php echo esc_html($category['name']); ?>
                        <?php if ([] !== $category['children']) : ?><span class="keyrano-mega-arrow" aria-hidden="true"></span><?php endif; ?>
                    </a>
                </li>
            <?php endforeach; ?>
        </ul>
        <?php foreach ($menu_categories as $category) :
            $branches = $category['children'] ?: [$category];
            $selected_branch = $branches[0]['id'];
            foreach ($branches as $branch) {
                if ($branch['active']) {
                    $selected_branch = $branch['id'];
                    break;
                }
            }
            ?>
            <section class="keyrano-mega-category<?php echo [] === $category['children'] ? ' keyrano-mega-category--single' : ''; ?>" id="keyrano-menu-category-<?php echo esc_attr($category['id']); ?>" data-mega-category="<?php echo esc_attr($category['id']); ?>" data-mega-initial="<?php echo $category['id'] === $selected_id ? 'true' : 'false'; ?>">
                <?php if ([] !== $category['children']) : ?>
                    <div class="keyrano-mega-sections">
                        <button class="keyrano-mega-back" type="button" data-mega-back="root"><span aria-hidden="true"></span><?php esc_html_e('Zurück zu Produkten', 'keycore-platform'); ?></button>
                        <ul aria-label="<?php echo esc_attr($category['name']); ?>">
                            <?php foreach ($branches as $branch) : ?>
                                <li><a href="<?php echo esc_url($branch['url'] ?: '#keyrano-menu-branch-' . $branch['id']); ?>" data-mega-branch="<?php echo esc_attr($branch['id']); ?>"<?php echo $branch['current'] ? ' aria-current="page"' : ''; ?>>
                                    <?php echo esc_html($branch['name']); ?><span class="keyrano-mega-arrow" aria-hidden="true"></span>
                                </a></li>
                            <?php endforeach; ?>
                            <?php if ('' !== $category['url']) : ?>
                                <li><a class="keyrano-mega-category-all" href="<?php echo esc_url($category['url']); ?>"><?php esc_html_e('Gesamte Kategorie', 'keycore-platform'); ?></a></li>
                            <?php endif; ?>
                        </ul>
                    </div>
                <?php endif; ?>
                <?php foreach ($branches as $branch) : ?>
                    <div class="keyrano-mega-content" id="keyrano-menu-branch-<?php echo esc_attr($branch['id']); ?>" data-mega-content="<?php echo esc_attr($branch['id']); ?>" data-mega-initial="<?php echo $branch['id'] === $selected_branch ? 'true' : 'false'; ?>">
                        <button class="keyrano-mega-back" type="button" data-mega-back="sections"><span aria-hidden="true"></span><?php echo esc_html($category['name']); ?></button>
                        <div class="keyrano-mega-heading">
                            <h2><?php echo esc_html($branch['name']); ?></h2>
                            <?php if ('' !== $branch['url']) : ?>
                                <a class="keyrano-mega-all" href="<?php echo esc_url($branch['url']); ?>"><?php esc_html_e('Alle anzeigen', 'keycore-platform'); ?></a>
                            <?php endif; ?>
                        </div>
                        <?php $render_links($branch['children']); ?>
                    </div>
                <?php endforeach; ?>
            </section>
        <?php endforeach; ?>
    </div>
</details>
