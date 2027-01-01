import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { publicCheckoutUrl } from "./checkout-urls.ts";

test("an unset, blank, or non-https value is not a checkout URL", () => {
  assert.equal(publicCheckoutUrl(undefined), undefined);
  assert.equal(publicCheckoutUrl(null), undefined);
  assert.equal(publicCheckoutUrl(""), undefined);
  assert.equal(publicCheckoutUrl("   "), undefined);
  assert.equal(publicCheckoutUrl("http://pay.example/pro"), undefined);
  assert.equal(publicCheckoutUrl("javascript:alert(1)"), undefined);
  assert.equal(publicCheckoutUrl("/billing/pay"), undefined);
  assert.equal(publicCheckoutUrl("not a url"), undefined);
});

test("an https checkout URL is kept", () => {
  assert.equal(publicCheckoutUrl("https://buy.polar.sh/pro"), "https://buy.polar.sh/pro");
  assert.equal(
    publicCheckoutUrl("  https://buy.polar.sh/team?foo=1  "),
    "https://buy.polar.sh/team?foo=1",
  );
});

// Static checkout links used to bypass server checkout, identity and availability checks.
test("static checkout URL configuration is no longer read by the pricing implementation", () => {
  const root = new URL("../../../", import.meta.url);
  for (const path of [
    "src/lib/billing/checkout-urls.ts",
    "src/components/site/pricing-table.tsx",
    "src/components/site/billing-usage.tsx",
  ]) {
    const source = readFileSync(new URL(path, root), "utf8");
    assert.doesNotMatch(source, /PLAN_CHECKOUT_URLS|planCheckoutCta|VITE_POLAR_CHECKOUT_/);
  }
});

test("new paid-plan requests in pricing and Settings use the account-bound server entry point", () => {
  const root = new URL("../../../", import.meta.url);
  for (const path of [
    "src/components/site/pricing-table.tsx",
    "src/components/site/billing-usage.tsx",
  ]) {
    const source = readFileSync(new URL(path, root), "utf8");
    assert.match(source, /startPolarCheckout\(\{\s*data:\s*\{[^}]*expectedUserId:/);
    assert.doesNotMatch(source, /href=\{checkout/);
  }
});
