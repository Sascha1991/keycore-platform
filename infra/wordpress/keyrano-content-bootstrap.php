<?php

if (! defined('ABSPATH')) {
    throw new RuntimeException('Run this file through WP-CLI.');
}

const KEYRANO_CONTENT_HASH_META = '_keyrano_staging_content_hash';

/** @return array<string, array{title: string, content: string}> */
function keyrano_content_pages(): array
{
    return [
        'haeufige-fragen' => [
            'title' => 'Häufige Fragen',
            'content' => keyrano_faq_content(),
        ],
        'kontakt' => [
            'title' => 'Kontakt',
            'content' => keyrano_contact_content(),
        ],
        'key-aktivieren' => [
            'title' => 'Key aktivieren',
            'content' => keyrano_activation_content(),
        ],
        'bestellstatus' => [
            'title' => 'Bestellstatus',
            'content' => keyrano_order_status_content(),
        ],
        'impressum' => [
            'title' => 'Impressum',
            'content' => keyrano_legal_content([
                'Anbieterkennzeichnung' => '[Unternehmensname, Rechtsform und Anschrift ergänzen]',
                'Vertretung und Register' => '[Vertretungsberechtigte und Registerangaben ergänzen]',
                'Kontakt und Steuerangaben' => '[Rechtlich freigegebene Kontakt- und Steuerangaben ergänzen]',
                'Weitere Pflichtangaben' => '[Geprüfte Pflichtangaben ergänzen]',
            ]),
        ],
        'datenschutz' => [
            'title' => 'Datenschutz',
            'content' => keyrano_legal_content([
                'Verantwortliche Stelle' => '[Verantwortliche Stelle und Kontakt ergänzen]',
                'Verarbeitete Daten und Zwecke' => '[Geprüfte Verarbeitungstätigkeiten und Rechtsgrundlagen ergänzen]',
                'Empfänger und Speicherdauer' => '[Geprüfte Empfänger, Übermittlungen und Löschfristen ergänzen]',
                'Betroffenenrechte' => '[Rechtlich geprüfte Informationen zu Betroffenenrechten ergänzen]',
            ]),
        ],
        'agb' => [
            'title' => 'AGB',
            'content' => keyrano_legal_content([
                'Geltungsbereich und Vertragspartner' => '[Rechtlich geprüften Geltungsbereich und Vertragspartner ergänzen]',
                'Vertragsschluss und Leistung' => '[Rechtlich geprüfte Regelungen ergänzen]',
                'Preise und Zahlung' => '[Rechtlich geprüfte Preis- und Zahlungsbedingungen ergänzen]',
                'Gewährleistung und Haftung' => '[Rechtlich geprüfte Regelungen ergänzen]',
            ]),
        ],
        'widerrufsbelehrung' => [
            'title' => 'Widerrufsbelehrung',
            'content' => keyrano_legal_content([
                'Widerrufsrecht' => '[Rechtlich geprüfte Widerrufsbelehrung ergänzen]',
                'Widerrufsfrist und Ausübung' => '[Geprüfte Frist, Form und Kontaktangaben ergänzen]',
                'Folgen des Widerrufs' => '[Rechtlich geprüfte Folgen ergänzen]',
                'Digitale Inhalte' => '[Rechtlich geprüfte Regelung für digitale Inhalte ergänzen]',
            ]),
        ],
    ];
}

function keyrano_page_intro(string $kicker, string $intro): string
{
    return <<<HTML
<!-- wp:group {"className":"keyrano-content-header","layout":{"type":"constrained"}} -->
<div class="wp-block-group keyrano-content-header"><p class="keyrano-content-kicker">{$kicker}</p><p class="keyrano-content-intro">{$intro}</p></div>
<!-- /wp:group -->
HTML;
}

function keyrano_faq_item(string $question, string $answer): string
{
    return <<<HTML
<!-- wp:details {"className":"keyrano-faq-item"} -->
<details class="wp-block-details keyrano-faq-item"><summary>{$question}</summary><!-- wp:paragraph -->
<p>{$answer}</p>
<!-- /wp:paragraph --></details>
<!-- /wp:details -->
HTML;
}

function keyrano_faq_group(string $title, string $items): string
{
    return <<<HTML
<!-- wp:group {"className":"keyrano-content-section keyrano-faq-group","layout":{"type":"constrained"}} -->
<div class="wp-block-group keyrano-content-section keyrano-faq-group"><!-- wp:heading -->
<h2 class="wp-block-heading">{$title}</h2>
<!-- /wp:heading -->{$items}</div>
<!-- /wp:group -->
HTML;
}

function keyrano_help_buttons(string $primary_url, string $primary_label, string $secondary_url, string $secondary_label): string
{
    return '<!-- wp:buttons --><div class="wp-block-buttons">' .
        '<!-- wp:button --><div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="' . esc_url($primary_url) . '">' . esc_html($primary_label) . '</a></div><!-- /wp:button -->' .
        '<!-- wp:button {"className":"is-style-outline"} --><div class="wp-block-button is-style-outline"><a class="wp-block-button__link wp-element-button" href="' . esc_url($secondary_url) . '">' . esc_html($secondary_label) . '</a></div><!-- /wp:button -->' .
        '</div><!-- /wp:buttons -->';
}

function keyrano_faq_content(): string
{
    $groups = keyrano_faq_group('Bestellung &amp; Bezahlung',
        keyrano_faq_item('Wo finde ich meine Käufe?', 'Melde dich unter „Mein Konto“ an und öffne „Meine Käufe“. Dort findest du den Status deiner Bestellungen und die verfügbaren Dokumente.') .
        keyrano_faq_item('Warum ist mein Kauf noch in Bearbeitung?', 'Die Bestellung ist noch nicht fertig verarbeitet. Sieh später erneut nach. Wenn der Status unverändert bleibt, kannst du im Kundenkonto eine Supportanfrage zum Kauf stellen.') .
        keyrano_faq_item('Welche Zahlungsarten sind verfügbar?', 'Die verfügbaren Zahlungsarten werden im Checkout angezeigt. Die aktuelle Staging-Umgebung verwendet ausschließlich ausdrücklich gekennzeichnete synthetische Testzahlungen.'));
    $groups .= keyrano_faq_group('Produktschlüssel &amp; Aktivierung',
        keyrano_faq_item('Wann kann ich meinen Key sehen?', 'Sobald der Key verfügbar ist, erscheint in den Kaufdetails die Schaltfläche „Key anzeigen“. Der Schlüssel steht nicht in der Bestellübersicht.') .
        keyrano_faq_item('Wo aktiviere ich meinen Key?', 'Verwende die Plattform, die beim Produkt angegeben ist. Die Seite „Key aktivieren“ hilft dir dabei, die richtige Plattform und die nächsten Schritte zu finden.'));
    $groups .= keyrano_faq_group('Rechnung',
        keyrano_faq_item('Wo kann ich die Rechnung herunterladen?', 'Öffne unter „Meine Käufe“ die Details der Bestellung. Sobald dort „Rechnung herunterladen“ angezeigt wird, kannst du das PDF abrufen. Staging-Dokumente sind synthetische Testdokumente und keine rechtlich gültigen Rechnungen.'));
    $groups .= keyrano_faq_group('Kundenkonto &amp; Support',
        keyrano_faq_item('Wo finde ich die Support-ID wieder?', 'Nach dem Absenden wird dir die kurze Support-ID angezeigt. Du findest dieselbe ID später in „Meine Supportfälle“ und im Nachrichtenverlauf des Falls.') .
        keyrano_faq_item('Welche Angaben helfen bei einer Anfrage?', 'Wähle den betroffenen Kauf, falls vorhanden, und beschreibe kurz das Problem. Sende keine Passwörter, Kaufcodes oder Produktschlüssel.'));

    return '<!-- wp:group {"className":"keyrano-content-shell keyrano-faq-page","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-content-shell keyrano-faq-page">' .
        keyrano_page_intro('Hilfe &amp; Service', 'Kurze Antworten zu Bestellung, Konto und sicherer Bereitstellung.') .
        '<!-- wp:group {"className":"keyrano-faq-list","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-faq-list">' . $groups . '</div><!-- /wp:group --></div><!-- /wp:group -->';
}

function keyrano_contact_content(): string
{
    return '<!-- wp:group {"className":"keyrano-content-shell","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-content-shell">' .
        keyrano_page_intro('Hilfe &amp; Service', 'Im Kundenkonto stellst du neue Supportanfragen und findest deine bestehenden Fälle mit Nachrichtenverlauf wieder.') .
        keyrano_help_buttons(wc_get_account_endpoint_url('support'), 'Zum Support', wc_get_account_endpoint_url('lost-password'), 'Passwort vergessen') .
        '<!-- wp:heading --><h2 class="wp-block-heading">Deine Anfrage</h2><!-- /wp:heading -->' .
        '<!-- wp:paragraph --><p>Wähle unter „Support“ das passende Thema und bei Fragen zu einer Bestellung den betroffenen Kauf. Beschreibe kurz, was passiert ist.</p><!-- /wp:paragraph -->' .
        '<!-- wp:paragraph {"className":"keyrano-content-notice"} --><p class="keyrano-content-notice"><strong>Sicherheitshinweis:</strong> Teile niemals Passwörter, vollständige Produktschlüssel oder Zahlungsdaten.</p><!-- /wp:paragraph -->' .
        '</div><!-- /wp:group -->';
}

function keyrano_activation_content(): string
{
    return '<!-- wp:group {"className":"keyrano-content-shell","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-content-shell">' .
        keyrano_page_intro('Hilfe &amp; Service', 'Welche Plattform und Region für deinen Schlüssel vorgesehen sind, steht beim Produkt. Entscheidend sind diese Angaben, nicht der Name des Spiels oder Programms allein.') .
        '<!-- wp:heading --><h2 class="wp-block-heading">Von deinem Kauf zur Aktivierung</h2><!-- /wp:heading -->' .
        '<!-- wp:list {"ordered":true} --><ol class="wp-block-list"><!-- wp:list-item --><li>Öffne in „Meine Käufe“ den passenden Kauf und wähle „Key anzeigen“, sobald der Schlüssel bereitsteht.</li><!-- /wp:list-item -->' .
        '<!-- wp:list-item --><li>Nutze das Konto und die offizielle Website oder App der ausgewiesenen Plattform. Folge dort der Anleitung zur Einlösung.</li><!-- /wp:list-item -->' .
        '<!-- wp:list-item --><li>Falls die Aktivierung scheitert, beschreibe die Fehlermeldung im Supportfall und lass den Schlüssel weg.</li><!-- /wp:list-item --></ol><!-- /wp:list -->' .
        keyrano_help_buttons(wc_get_account_endpoint_url('meine-kaeufe'), 'Meine Käufe öffnen', wc_get_account_endpoint_url('support'), 'Zum Support') .
        '</div><!-- /wp:group -->';
}

function keyrano_order_status_content(): string
{
    return '<!-- wp:group {"className":"keyrano-content-shell","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-content-shell">' .
        keyrano_page_intro('Hilfe &amp; Service', 'Unter „Meine Käufe“ siehst du den aktuellen Status. Öffne die Kaufdetails, um einen verfügbaren Key anzuzeigen oder deine Rechnung herunterzuladen.') .
        keyrano_help_buttons(wc_get_account_endpoint_url('meine-kaeufe'), 'Meine Käufe öffnen', wc_get_account_endpoint_url('kauf-hinzufuegen'), 'Gastkauf hinzufügen') .
        '<!-- wp:heading --><h2 class="wp-block-heading">Dein Gastkauf fehlt?</h2><!-- /wp:heading -->' .
        '<!-- wp:paragraph --><p>Wenn du für einen Gastkauf einen Kaufcode erhalten hast, kannst du ihn unter „Kauf hinzufügen“ deinem Konto zuordnen. Gib den Code nur im geschützten Kundenkonto ein.</p><!-- /wp:paragraph -->' .
        '<!-- wp:paragraph {"className":"keyrano-content-notice"} --><p class="keyrano-content-notice">Es gibt keine öffentliche Suche per Bestellnummer oder E-Mail-Adresse. So bleiben Bestelldaten vor fremdem Zugriff geschützt.</p><!-- /wp:paragraph -->' .
        '</div><!-- /wp:group -->';
}

/** @param array<string, string> $sections */
function keyrano_legal_content(array $sections): string
{
    $body = '';
    foreach ($sections as $heading => $placeholder) {
        $body .= '<!-- wp:group {"className":"keyrano-legal-section","layout":{"type":"constrained"}} --><section class="wp-block-group keyrano-legal-section"><h2 class="wp-block-heading">' . $heading . '</h2><p class="keyrano-placeholder">' . $placeholder . '</p></section><!-- /wp:group -->';
    }

    return '<!-- wp:group {"className":"keyrano-content-shell keyrano-legal-page","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-content-shell keyrano-legal-page">' .
        keyrano_page_intro('Rechtliches', 'Vorbereitete Inhaltsstruktur für die spätere rechtliche Prüfung und Freigabe.') .
        '<!-- wp:paragraph {"className":"keyrano-content-notice keyrano-content-notice--warning"} --><p class="keyrano-content-notice keyrano-content-notice--warning"><strong>Entwurf:</strong> Dieser Inhalt ist nicht rechtlich geprüft und nicht produktionsbereit.</p><!-- /wp:paragraph -->' .
        '<!-- wp:group {"className":"keyrano-legal-body","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-legal-body">' . $body . '</div><!-- /wp:group -->' .
        '</div><!-- /wp:group -->';
}

function keyrano_content_hash(string $content): string
{
    return hash('sha256', $content);
}

/** @return array{created: int, preserved: int, updated: int} */
function keyrano_ensure_pages(): array
{
    $result = ['created' => 0, 'preserved' => 0, 'updated' => 0];

    foreach (keyrano_content_pages() as $slug => $page) {
        $existing = get_page_by_path($slug, OBJECT, 'page');
        if (! $existing instanceof WP_Post) {
            $post_id = wp_insert_post([
                'post_content' => $page['content'],
                'post_name' => $slug,
                'post_status' => 'publish',
                'post_title' => $page['title'],
                'post_type' => 'page',
            ], true);
            if (is_wp_error($post_id)) {
                throw new RuntimeException('Could not create KeyRaNo page: ' . $slug);
            }
            update_post_meta((int) $post_id, KEYRANO_CONTENT_HASH_META, keyrano_content_hash($page['content']));
            ++$result['created'];
            continue;
        }

        $managed_hash = (string) get_post_meta($existing->ID, KEYRANO_CONTENT_HASH_META, true);
        if ($managed_hash === '' || ! hash_equals($managed_hash, keyrano_content_hash((string) $existing->post_content))) {
            ++$result['preserved'];
            continue;
        }

        if ((string) $existing->post_content !== $page['content']) {
            $updated = wp_update_post([
                'ID' => $existing->ID,
                'post_content' => $page['content'],
            ], true);
            if (is_wp_error($updated)) {
                throw new RuntimeException('Could not update KeyRaNo page: ' . $slug);
            }
            ++$result['updated'];
        }
        update_post_meta($existing->ID, KEYRANO_CONTENT_HASH_META, keyrano_content_hash($page['content']));
    }

    return $result;
}

/** @return array<string, string> */
function keyrano_shop_categories(): array
{
    return [
        'Games' => 'games',
        'Software' => 'software',
        'Gutscheinkarten' => 'gutscheinkarten-prepaid',
        'Abonnements' => 'abonnements',
    ];
}

function keyrano_ensure_shop_categories(): void
{
    $names = [
        'games' => 'Games',
        'software' => 'Software',
        'gutscheinkarten-prepaid' => 'Gutscheinkarten & Prepaid',
        'abonnements' => 'Abonnements',
    ];
    foreach ($names as $slug => $name) {
        if (! term_exists($slug, 'product_cat')) {
            $created = wp_insert_term($name, 'product_cat', ['slug' => $slug]);
            if (is_wp_error($created)) {
                throw new RuntimeException('Could not create required shop category: ' . $slug);
            }
        }
    }
}

function keyrano_page_url(string $slug): string
{
    $page = get_page_by_path($slug, OBJECT, 'page');
    if (! $page instanceof WP_Post) {
        throw new RuntimeException('Required KeyRaNo page is missing: ' . $slug);
    }
    $url = get_permalink($page);
    if (! is_string($url) || $url === '') {
        throw new RuntimeException('Could not resolve KeyRaNo page URL: ' . $slug);
    }
    return $url;
}

function keyrano_category_url(string $slug): string
{
    $term = get_term_by('slug', $slug, 'product_cat');
    if (! $term instanceof WP_Term) {
        throw new RuntimeException('Shop category is missing: ' . $slug);
    }
    $url = get_term_link($term);
    if (is_wp_error($url)) {
        throw new RuntimeException('Could not resolve shop category URL: ' . $slug);
    }
    return $url;
}

function keyrano_navigation_column(string $heading, array $links, string $link_type = 'page'): array
{
    $navigation = '';
    foreach ($links as $label => $slug) {
        $url = $link_type === 'category' ? keyrano_category_url($slug) : keyrano_page_url($slug);
        $attrs = wp_json_encode([
            'label' => $label,
            'type' => 'custom',
            'url' => esc_url($url),
        ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $navigation .= '<!-- wp:navigation-link ' . $attrs . ' /-->';
    }
    $markup = '<!-- wp:column --><div class="wp-block-column keyrano-footer-column"><h4 class="wp-block-heading">' . $heading . '</h4><!-- wp:navigation {"overlayMenu":"never","layout":{"type":"flex","orientation":"vertical"}} --><nav class="is-vertical wp-block-navigation">' . $navigation . '</nav><!-- /wp:navigation --></div><!-- /wp:column -->';

    $blocks = parse_blocks($markup);
    return $blocks[0];
}

function keyrano_fresh_footer(): string
{
    $columns = [
        keyrano_navigation_column('Shop', keyrano_shop_categories(), 'category'),
        keyrano_navigation_column('Hilfe &amp; Service', keyrano_help_links()),
        keyrano_navigation_column('Rechtliches', keyrano_legal_links()),
    ];
    $columns_markup = serialize_blocks($columns);

    return '<!-- wp:group {"className":"keyrano-site-footer","layout":{"type":"constrained"}} --><div class="wp-block-group keyrano-site-footer"><!-- wp:site-title {"level":2} /--><!-- wp:columns {"className":"keyrano-footer-columns"} --><div class="wp-block-columns keyrano-footer-columns">' . $columns_markup . '</div><!-- /wp:columns --><!-- wp:paragraph {"align":"center","fontSize":"small"} --><p class="has-text-align-center has-small-font-size">© ' . gmdate('Y') . ' KeyRaNo · Alle Rechte vorbehalten.</p><!-- /wp:paragraph --></div><!-- /wp:group -->';
}

/** @return array<string, string> */
function keyrano_help_links(): array
{
    return [
        'Häufige Fragen' => 'haeufige-fragen',
        'Kontakt' => 'kontakt',
        'Key aktivieren' => 'key-aktivieren',
        'Bestellstatus' => 'bestellstatus',
    ];
}

/** @return array<string, string> */
function keyrano_legal_links(): array
{
    return [
        'Impressum' => 'impressum',
        'Datenschutz' => 'datenschutz',
        'AGB' => 'agb',
        'Widerrufsbelehrung' => 'widerrufsbelehrung',
    ];
}

function keyrano_block_text(array $block): string
{
    $text = wp_strip_all_tags((string) ($block['innerHTML'] ?? ''));
    foreach (($block['innerBlocks'] ?? []) as $inner) {
        $text .= ' ' . keyrano_block_text($inner);
    }
    return trim(html_entity_decode(preg_replace('/\s+/u', ' ', $text) ?? '', ENT_QUOTES | ENT_HTML5, 'UTF-8'));
}

function keyrano_footer_column_index(array $columns, string $heading): ?int
{
    foreach ($columns as $index => $column) {
        if (str_contains(keyrano_block_text($column), $heading)) {
            return $index;
        }
    }
    return null;
}

function keyrano_column_is_empty(array $column): bool
{
    return keyrano_block_text($column) === '' && empty($column['innerBlocks']);
}

function keyrano_add_block_class(array &$block, string $class): void
{
    $classes = preg_split('/\s+/', trim((string) ($block['attrs']['className'] ?? ''))) ?: [];
    if (! in_array($class, $classes, true)) {
        $classes[] = $class;
        $block['attrs']['className'] = trim(implode(' ', $classes));
    }

    if (isset($block['innerContent']) && is_array($block['innerContent'])) {
        foreach ($block['innerContent'] as &$content) {
            if (! is_string($content) || ! str_contains($content, 'wp-block-columns')) {
                continue;
            }
            $processor = new WP_HTML_Tag_Processor($content);
            if ($processor->next_tag(['tag_name' => 'DIV', 'class_name' => 'wp-block-columns'])) {
                $processor->add_class($class);
                $content = $processor->get_updated_html();
            }
            break;
        }
        unset($content);
    }
}

function keyrano_rewrite_shop_links(array &$block): void
{
    if (($block['blockName'] ?? '') === 'core/navigation-link') {
        $label = html_entity_decode((string) ($block['attrs']['label'] ?? ''), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $categories = keyrano_shop_categories();
        if (isset($categories[$label])) {
            $slug = $categories[$label];
            $block['attrs']['url'] = esc_url(keyrano_category_url($slug));
        }
    }
    if (isset($block['innerBlocks']) && is_array($block['innerBlocks'])) {
        foreach ($block['innerBlocks'] as &$inner) {
            keyrano_rewrite_shop_links($inner);
        }
        unset($inner);
    }
}

function keyrano_enhance_columns(array &$block): bool
{
    if (($block['blockName'] ?? '') === 'core/columns') {
        $columns = &$block['innerBlocks'];
        $shop_index = keyrano_footer_column_index($columns, 'Shop');
        if ($shop_index !== null) {
            keyrano_rewrite_shop_links($columns[$shop_index]);
            $help_index = keyrano_footer_column_index($columns, 'Hilfe & Service');
            $legal_index = keyrano_footer_column_index($columns, 'Rechtliches');
            $available = [];
            foreach ($columns as $index => $column) {
                if ($index !== $shop_index && keyrano_column_is_empty($column)) {
                    $available[] = $index;
                }
            }
            if ($help_index === null) {
                $target = array_shift($available);
                if ($target === null) {
                    throw new RuntimeException('Footer has no empty column for Hilfe & Service. Manual content was preserved.');
                }
                $columns[$target] = keyrano_navigation_column('Hilfe &amp; Service', keyrano_help_links());
            }
            if ($legal_index === null) {
                $target = array_shift($available);
                if ($target === null) {
                    throw new RuntimeException('Footer has no empty column for Rechtliches. Manual content was preserved.');
                }
                $columns[$target] = keyrano_navigation_column('Rechtliches', keyrano_legal_links());
            }
            keyrano_add_block_class($block, 'keyrano-footer-columns');
            return true;
        }
    }

    if (isset($block['innerBlocks']) && is_array($block['innerBlocks'])) {
        foreach ($block['innerBlocks'] as &$inner) {
            if (keyrano_enhance_columns($inner)) {
                return true;
            }
        }
        unset($inner);
    }
    return false;
}

function keyrano_active_footer(): ?WP_Block_Template
{
    $template = get_block_template(get_stylesheet() . '//footer', 'wp_template_part');
    return $template instanceof WP_Block_Template ? $template : null;
}

function keyrano_ensure_footer(): string
{
    $footer = keyrano_active_footer();
    $footer_post_id = $footer instanceof WP_Block_Template && is_numeric($footer->wp_id)
        ? (int) $footer->wp_id
        : 0;
    $post = $footer_post_id > 0
        ? get_post($footer_post_id)
        : null;
    $created = false;
    if (! $post instanceof WP_Post) {
        $post_id = wp_insert_post([
            'post_content' => keyrano_fresh_footer(),
            'post_name' => 'footer',
            'post_status' => 'publish',
            'post_title' => 'Footer',
            'post_type' => 'wp_template_part',
        ], true);
        if (is_wp_error($post_id)) {
            throw new RuntimeException('Could not create the editable KeyRaNo footer.');
        }
        wp_set_object_terms((int) $post_id, get_stylesheet(), 'wp_theme');
        wp_set_object_terms((int) $post_id, 'footer', 'wp_template_part_area');
        $post = get_post((int) $post_id);
        if (! $post instanceof WP_Post) {
            throw new RuntimeException('Could not load the editable KeyRaNo footer.');
        }
        $created = true;
    }

    $blocks = parse_blocks((string) $post->post_content);
    $changed = false;
    foreach ($blocks as &$block) {
        if (keyrano_enhance_columns($block)) {
            $changed = true;
            break;
        }
    }
    if (! $changed) {
        throw new RuntimeException('Existing footer has no recognizable Shop column; it was not overwritten.');
    }
    $serialized = serialize_blocks($blocks);
    if ($serialized !== (string) $post->post_content) {
        $updated = wp_update_post(['ID' => $post->ID, 'post_content' => $serialized], true);
        if (is_wp_error($updated)) {
            throw new RuntimeException('Could not update the editable KeyRaNo footer.');
        }
        return $created ? 'created' : 'updated';
    }
    return $created ? 'created' : 'unchanged';
}

keyrano_ensure_shop_categories();
$page_result = keyrano_ensure_pages();
$footer_result = keyrano_ensure_footer();

WP_CLI::log(sprintf(
    'KeyRaNo content bootstrap: pages created=%d updated=%d preserved=%d; footer=%s',
    $page_result['created'],
    $page_result['updated'],
    $page_result['preserved'],
    $footer_result
));
