<?php defined('ABSPATH') || exit; ?>
    <h1><?php echo esc_html__('Rechnung nicht verfügbar', 'keycore-platform'); ?></h1>
    <p><?php echo esc_html__('Diese Rechnung ist derzeit nicht verfügbar.', 'keycore-platform'); ?></p>
    <p><a class="button" href="<?php echo esc_url(wc_get_account_endpoint_url('meine-kaeufe')); ?>"><?php echo esc_html__('Zurück zu Meine Käufe', 'keycore-platform'); ?></a></p>
