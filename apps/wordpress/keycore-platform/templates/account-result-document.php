<?php defined('ABSPATH') || exit; ?>
<!doctype html>
<html <?php language_attributes(); ?>>
<head>
    <meta charset="<?php bloginfo('charset'); ?>">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex,nofollow,noarchive">
    <title><?php echo esc_html($title); ?></title>
    <link rel="stylesheet" href="<?php echo esc_url($style_url); ?>">
</head>
<body class="keyrano-reveal-page">
    <main class="keyrano-reveal">
        <p class="keyrano-kicker">KeyRaNo</p>
        <?php $render_content(); ?>
    </main>
</body>
</html>
