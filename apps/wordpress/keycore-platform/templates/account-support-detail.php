<?php defined('ABSPATH') || exit; ?>
<section class="keyrano-account keyrano-account-surface keyrano-support-page">
    <?php if (null === $support_case) : ?>
        <div class="keyrano-empty-state"><strong><?php echo esc_html__('Dieser Supportfall ist nicht verfügbar.', 'keycore-platform'); ?></strong></div>
    <?php else : ?>
        <?php $status = (string) ($support_case['status'] ?? ''); ?>
        <nav class="keyrano-breadcrumbs" aria-label="<?php esc_attr_e('Brotkrümelnavigation', 'keycore-platform'); ?>">
            <a href="<?php echo esc_url(wc_get_account_endpoint_url('support')); ?>"><?php esc_html_e('Support', 'keycore-platform'); ?></a>
            <span aria-hidden="true">&rsaquo;</span>
            <span aria-current="page"><?php esc_html_e('Supportfall', 'keycore-platform'); ?></span>
        </nav>
        <header class="keyrano-account-page-header">
            <h2><?php echo esc_html(\KeyRaNo\Storefront\Plugin::support_label((string) ($support_case['category'] ?? 'OTHER'))); ?></h2>
            <div class="keyrano-support-meta">
                <span class="keyrano-support-reference"><?php echo esc_html__('Support-ID:', 'keycore-platform'); ?> <?php echo esc_html(\KeyRaNo\Storefront\Plugin::support_reference((string) ($support_case['id'] ?? ''))); ?></span>
                <span class="keyrano-badge keyrano-badge--<?php echo esc_attr(\KeyRaNo\Storefront\Plugin::support_status_tone($status)); ?>"><?php echo esc_html(\KeyRaNo\Storefront\Plugin::support_label($status)); ?></span>
            </div>
        </header>
        <?php if ([] !== $messages) : ?>
            <h3 id="keyrano-support-history"><?php esc_html_e('Nachrichtenverlauf', 'keycore-platform'); ?></h3>
            <ol class="keyrano-support-messages" aria-labelledby="keyrano-support-history">
                <?php foreach ($messages as $message) : ?>
                    <?php
                    $own_message = 'CUSTOMER' === ($message['authorType'] ?? '');
                    $created_at = strtotime((string) ($message['createdAt'] ?? ''));
                    ?>
                    <li<?php echo $own_message ? ' class="keyrano-support-message--customer"' : ''; ?>>
                        <header>
                            <strong><?php echo esc_html($own_message ? __('Du', 'keycore-platform') : __('KeyRaNo Support', 'keycore-platform')); ?></strong>
                            <?php if (false !== $created_at) : ?>
                                <time datetime="<?php echo esc_attr(gmdate('c', $created_at)); ?>"><?php echo esc_html(wp_date('d.m.Y H:i', $created_at)); ?></time>
                            <?php endif; ?>
                        </header>
                        <p><?php echo esc_html((string) ($message['body'] ?? '')); ?></p>
                    </li>
                <?php endforeach; ?>
            </ol>
        <?php endif; ?>
        <?php if (in_array($status, ['OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_INTERNAL'], true)) : ?>
            <section class="keyrano-form-card"><h3><?php echo esc_html__('Antwort hinzufügen', 'keycore-platform'); ?></h3><p><?php echo esc_html__('Teile keine Passwörter, Kaufcodes oder Produktschlüssel.', 'keycore-platform'); ?></p><form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>"><input type="hidden" name="action" value="keyrano_support_reply"><input type="hidden" name="case_id" value="<?php echo esc_attr((string) ($support_case['id'] ?? '')); ?>"><?php wp_nonce_field('keyrano_support_reply_' . (string) ($support_case['id'] ?? '')); ?><div class="keyrano-field"><label for="keyrano-support-reply"><?php echo esc_html__('Nachricht', 'keycore-platform'); ?></label><textarea id="keyrano-support-reply" name="message" maxlength="5000" required></textarea></div><button type="submit" class="button keyrano-button"><?php echo esc_html__('Antwort senden', 'keycore-platform'); ?></button></form></section>
        <?php endif; ?>
    <?php endif; ?>
</section>
