import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const cssPath = "apps/wordpress/keycore-platform/assets/keyrano.css";
const ordersTemplatePath =
  "apps/wordpress/keycore-platform/templates/account-orders.php";

describe("KeyRaNo account presentation", () => {
  it("styles the WooCommerce account even without a plugin-rendered surface", async () => {
    const css = await readFile(cssPath, "utf8");
    expect(css).toMatch(
      /body\.woocommerce-account,\s*body\.woocommerce-account \.wp-site-blocks,\s*body\.woocommerce-account main\s*\{\s*background: #0c0b12;\s*color: #f7f5ff;/u,
    );
    expect(css).toContain(
      "body.woocommerce-account .woocommerce-MyAccount-navigation ul",
    );
    expect(css).toContain(
      "body.woocommerce-account .woocommerce :is(.input-text, select)",
    );
    expect(css).toContain(
      "body.woocommerce-account .woocommerce table.shop_table",
    );
  });

  it("keeps purchase status pills dark and readable inside the account UI", async () => {
    const [css, orders, detail] = await Promise.all([
      readFile(cssPath, "utf8"),
      readFile(ordersTemplatePath, "utf8"),
      readFile(
        "apps/wordpress/keycore-platform/templates/account-order-detail.php",
        "utf8",
      ),
    ]);

    for (const template of [orders, detail]) {
      expect(template).toMatch(/keyrano-badge--<\?php.*::status_tone\(/u);
    }
    for (const tone of ["pending", "positive", "neutral", "danger"]) {
      expect(css).toMatch(
        new RegExp(
          `\\.keyrano-badge--${tone} \\{ background: #[1-3][a-f0-9]{5}; border-color: #[a-f0-9]{6}; color: #[a-f0-9]{6}; \\}`,
          "u",
        ),
      );
    }
  });

  it("renders an account-scoped dark empty-purchase panel", async () => {
    const [css, template] = await Promise.all([
      readFile(cssPath, "utf8"),
      readFile(ordersTemplatePath, "utf8"),
    ]);

    expect(template).toContain("keyrano-state keyrano-empty-state");
    expect(template).toContain("Noch keine Käufe vorhanden.");
    expect(css).toMatch(
      /\.keyrano-account-surface \.keyrano-empty-state \{[\s\S]*?background: #15131c;[\s\S]*?border-left: 4px solid #8b5cf6;[\s\S]*?border-radius: 8px;[\s\S]*?color: #c9c3d6;[\s\S]*?grid-template-columns: 20px minmax\(0, 1fr\);[\s\S]*?\}/u,
    );
    expect(css).toContain(
      "body.woocommerce-account .keyrano-account-surface .keyrano-empty-state::before",
    );
  });
});
