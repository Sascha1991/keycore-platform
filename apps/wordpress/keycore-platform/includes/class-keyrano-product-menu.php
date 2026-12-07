<?php

declare(strict_types=1);

namespace KeyRaNo\Storefront;

final class Product_Menu
{
    private const ROOTS = [
        'neuerscheinungen', 'games', 'spielkonten', 'in-game-items', 'gutscheinkarten-prepaid',
        'software', 'abonnements', 'krypto-gutscheine', 'esim-mobilfunk', 'roblox-game-items', 'angebote',
    ];

    // Ordering and wording for the storefront only; import classification is unchanged.
    private const LABELS = [
        'neuerscheinungen' => 'Neuerscheinungen',
        'games' => 'Spiele',
        'games-plattformen' => 'Plattformen',
        'games-plattformen-pc' => 'PC',
        'games-plattformen-pc-steam' => 'Steam',
        'games-plattformen-pc-epic-games' => 'Epic Games',
        'games-plattformen-pc-battle-net' => 'Battle.net',
        'games-plattformen-pc-ubisoft' => 'Ubisoft',
        'games-plattformen-pc-gog' => 'GOG',
        'games-plattformen-pc-microsoft-store' => 'Microsoft Store',
        'games-plattformen-pc-rockstar' => 'Rockstar Games',
        'games-plattformen-pc-ea-app' => 'EA App',
        'games-plattformen-konsolen' => 'Konsolen',
        'games-plattformen-konsolen-ps5' => 'PlayStation 5',
        'games-plattformen-konsolen-ps4' => 'PlayStation 4',
        'games-plattformen-konsolen-xbox-series' => 'Xbox Series X|S',
        'games-plattformen-konsolen-xbox-one' => 'Xbox One',
        'games-plattformen-konsolen-switch' => 'Nintendo Switch',
        'games-plattformen-konsolen-meta-quest' => 'Meta Quest',
        'games-plattformen-mobil' => 'Mobil',
        'games-genres' => 'Genres',
        'games-preise' => 'Preisspannen',
        'games-reihen' => 'Beliebte Reihen',
        'games-vorbestellungen' => 'Vorbestellungen & Neuerscheinungen',
        'games-dlc' => 'DLCs & Erweiterungen',
        'spielkonten' => 'Spielkonten',
        'spielkonten-plattformen' => 'Plattformen',
        'in-game-items' => 'In-Game-Items',
        'in-game-items-waehrungen' => 'In-Game-Währungen',
        'in-game-items-items' => 'In-Game-Items',
        'in-game-items-konten' => 'In-Game-Konten',
        'in-game-items-boosting' => 'In-Game-Boosting',
        'gutscheinkarten-prepaid' => 'Geschenkkarten',
        'gutscheinkarten-prepaid-gaming' => 'Gaming',
        'gutscheinkarten-prepaid-lifestyle' => 'Lifestyle',
        'gutscheinkarten-prepaid-marken' => 'Marken',
        'gutscheinkarten-prepaid-skin-marktplaetze' => 'Skin-Marktplätze',
        'software' => 'Software',
        'software-betriebssysteme' => 'Betriebssysteme',
        'software-buero' => 'Büro & Produktivität',
        'software-sicherheit' => 'Sicherheit & Antivirus',
        'software-kreativ' => 'Grafik, Video & Audio',
        'abonnements' => 'Abonnements',
        'abonnements-gaming' => 'Gaming',
        'abonnements-streaming' => 'Streaming',
        'abonnements-musik' => 'Musik',
        'abonnements-community' => 'Community',
        'krypto-gutscheine' => 'Krypto-Gutscheine',
        'esim-mobilfunk' => 'eSIM & Handy-Aufladungen',
        'roblox-game-items' => 'Roblox-Artikel',
        'angebote' => 'Angebote',
    ];

    public static function build(array $categories, array $facets, ?string $selected): array
    {
        foreach ($facets as $facet) {
            $slug = $facet['slug'];
            $path = array_values(array_filter(
                array_keys(self::LABELS),
                static fn (string $part): bool => $slug === $part || str_starts_with($slug, $part . '-')
            ));
            if ([] === $path || ! in_array($path[0], self::ROOTS, true)) {
                continue;
            }
            if ($slug !== end($path)) {
                $path[] = $slug;
            }
            self::add_facet($categories, $path, $facet, $selected === $slug);
        }

        return self::arrange($categories, array_flip(array_keys(self::LABELS)));
    }

    public static function facet_title(array $facet): string
    {
        $slug = $facet['slug'];
        if (isset(self::LABELS[$slug])) {
            return __(self::LABELS[$slug], 'keycore-platform');
        }
        $parts = explode(' / ', $facet['label']);
        $name = trim(end($parts));
        return '' !== $name ? $name : __('Produkte', 'keycore-platform');
    }

    private static function add_facet(array &$items, array $path, array $facet, bool $current): void
    {
        $slug = array_shift($path);
        $index = array_search($slug, array_column($items, 'slug'), true);
        if (false === $index) {
            $index = count($items);
            $items[] = [
                'id' => 'catalog-' . $slug,
                'slug' => $slug,
                'name' => self::LABELS[$slug] ?? self::facet_title($facet),
                'url' => '',
                'current' => false,
                'active' => false,
                'children' => [],
            ];
        }
        if ([] !== $path) {
            self::add_facet($items[$index]['children'], $path, $facet, $current);
        } elseif ('' === $items[$index]['url']) {
            $items[$index]['url'] = Kinguin_Preview::url($slug);
            $items[$index]['current'] = $current;
        }
    }

    private static function arrange(array $items, array $rank): array
    {
        usort($items, static fn (array $a, array $b): int =>
            ($rank[$a['slug']] ?? PHP_INT_MAX) <=> ($rank[$b['slug']] ?? PHP_INT_MAX)
        );
        foreach ($items as &$item) {
            if (isset(self::LABELS[$item['slug']])) {
                $item['name'] = __(self::LABELS[$item['slug']], 'keycore-platform');
            }
            $item['children'] = self::arrange($item['children'], $rank);
            $item['active'] = $item['current'] || in_array(true, array_column($item['children'], 'active'), true);
        }
        unset($item);
        return $items;
    }
}
