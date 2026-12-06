<?php

use KeyRaNo\Storefront\Coming_Soon;

defined('ABSPATH') || exit;
$css = 'assets/keyrano-coming-soon.css';
$script = 'assets/keyrano-coming-soon.js';
$release = Coming_Soon::release();
$release_label = $release->format('d.m.Y');
$asset_url = static function (string $file): string {
    return add_query_arg('ver', (string) filemtime(KEYRANO_PLUGIN_DIR . '/' . $file), plugins_url($file, KEYRANO_PLUGIN_FILE));
};
?>
<!doctype html>
<html lang="de">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="<?php echo esc_attr('KeyRaNo – Dein Key. Direkt. Ohne Warten. Geplanter Shop-Start: ' . $release_label); ?>">
    <meta name="theme-color" content="#08050e">
    <title><?php echo esc_html('KeyRaNo | Coming Soon – ' . $release_label); ?></title>
    <link rel="stylesheet" href="<?php echo esc_url($asset_url($css)); ?>">
    <script defer src="<?php echo esc_url($asset_url($script)); ?>"></script>
</head>
<body class="keyrano-coming-soon">
    <header class="keyrano-coming-soon__header">
        <span class="keyrano-coming-soon__wordmark">Key<b>Ra</b>No</span>
        <span class="keyrano-coming-soon__status"><i aria-hidden="true"></i> Shop in der finalen Phase</span>
    </header>
    <main class="keyrano-coming-soon__main">
        <section class="keyrano-coming-soon__hero" aria-labelledby="keyrano-launch-brand">
            <h1 id="keyrano-launch-brand" class="keyrano-coming-soon__logo">
                <img src="<?php echo esc_url($asset_url('assets/keyrano-coming-soon-logo.webp')); ?>" alt="KeyRaNo – Dein Key. Direkt. Ohne Warten." width="1672" height="941" fetchpriority="high">
            </h1>
            <p class="keyrano-coming-soon__eyebrow">Coming soon</p>
            <h2 class="keyrano-coming-soon__headline">Wir sind fast so weit.<strong>Dein Key wartet.</strong></h2>
            <p class="keyrano-coming-soon__intro">Die letzten Vorbereitungen laufen auf Hochtouren. Unser Shop befindet sich in der finalen Entwicklungsphase und öffnet schon bald seine digitalen Türen.</p>
            <div class="keyrano-coming-soon__release">
                <small>Offizieller Release</small>
                <time datetime="<?php echo esc_attr(Coming_Soon::RELEASE_DATE); ?>"><?php echo esc_html($release_label); ?></time>
            </div>
            <div class="keyrano-coming-soon__countdown" data-target="<?php echo esc_attr($release->format(DATE_ATOM)); ?>" aria-label="Countdown bis zum geplanten Shop-Start">
                <?php foreach (['Tage', 'Stunden', 'Minuten', 'Sekunden'] as $label) : ?>
                    <div class="keyrano-coming-soon__tile">
                        <span class="keyrano-coming-soon__number" data-countdown-value>–</span>
                        <span class="keyrano-coming-soon__label"><?php echo esc_html($label); ?></span>
                    </div>
                <?php endforeach; ?>
            </div>
            <p class="keyrano-coming-soon__return" data-countdown-message><strong>Schau in den nächsten Tagen wieder vorbei!</strong><br>Wir freuen uns darauf, dich bei KeyRaNo begrüßen zu dürfen.</p>
            <p class="keyrano-coming-soon__return" data-countdown-expired hidden>Der geplante Release-Tag ist da. Schau wieder vorbei, sobald der Shop freigeschaltet ist.</p>
        </section>
    </main>
    <footer class="keyrano-coming-soon__foot">
        <span>© 2026 KeyRaNo · Dein Key. Direkt. Ohne Warten.</span>
        <a class="keyrano-coming-soon__admin" href="<?php echo esc_url(wp_login_url(home_url('/'))); ?>">Admin-Login</a>
    </footer>
</body>
</html>
