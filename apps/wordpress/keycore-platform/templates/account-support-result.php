<?php defined('ABSPATH') || exit; ?>
<section class="keyrano-account keyrano-account-surface">
    <div class="keyrano-empty-state">
        <?php if ('CREATED' === $result) : ?>
            <strong><?php echo esc_html__('Wir haben Ihre Supportanfrage erhalten.', 'keycore-platform'); ?></strong>
            <?php if (null !== $case_id) : ?>
                <p><?php echo esc_html__('Wir bearbeiten Ihre Anfrage unter der Support-ID', 'keycore-platform'); ?> <strong><?php echo esc_html(\KeyRaNo\Storefront\Plugin::support_reference($case_id)); ?></strong>.</p>
            <?php endif; ?>
            <p><?php echo esc_html($email_accepted
                ? __('Sie erhalten zusätzlich eine E-Mail mit Ihrer Support-ID.', 'keycore-platform')
                : __('Die Bestätigungs-E-Mail konnte nicht versendet werden.', 'keycore-platform')); ?></p>
            <p><?php echo esc_html__('Ihre Supportfälle können Sie in Ihrem Kundenkonto unter „Support“ einsehen.', 'keycore-platform'); ?></p>
        <?php else : ?>
            <strong><?php echo esc_html('UPDATED' === $result ? __('Antwort wurde hinzugefügt.', 'keycore-platform') : __('Supportanfrage konnte nicht bearbeitet werden.', 'keycore-platform')); ?></strong>
        <?php endif; ?>
        <div class="keyrano-result-actions">
            <?php if (null !== $case_id && in_array($result, ['CREATED', 'UPDATED'], true)) : ?>
                <a class="keyrano-button" href="<?php echo esc_url(wc_get_account_endpoint_url('support-details') . rawurlencode($case_id) . '/'); ?>"><?php echo esc_html__('Supportfall öffnen', 'keycore-platform'); ?></a>
            <?php endif; ?>
            <a href="<?php echo esc_url(wc_get_account_endpoint_url('support')); ?>"><?php echo esc_html__('Zurück zum Support', 'keycore-platform'); ?></a>
        </div>
    </div>
</section>
