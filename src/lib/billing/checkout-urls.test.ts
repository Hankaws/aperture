import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as checkoutUrls from "./checkout-urls.ts";
import { publicCheckoutUrl } from "./checkout-urls.ts";
import { confirmedPricingCheckout } from "./checkout-availability.ts";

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

// The four legacy CTA scenarios are retained below as security controls, not
// assertions of the retired behavior (configured static links bypassed checkout).
const absent = {
  sales: undefined,
  pending: false,
  signedIn: false,
  accountSales: undefined,
  accountFresh: false,
};

test("without a URL or an explicit availability read neither paid plan can open checkout", () => {
  const source = readFileSync(
    new URL("../../components/site/pricing-table.tsx", import.meta.url),
    "utf8",
  );
  assert.equal(confirmedPricingCheckout(absent), false);
  assert.match(source, /closed=\{!canBuy\}/);
  assert.match(source, /if \(closed && isPaidPlan\(plan.id\)\)[\s\S]*?<Button[^>]*disabled>/);
  assert.match(source, /return id === "pro" \|\| id === "team"/);
});

test("valid legacy Pro and Team URLs cannot substitute for an explicit server permission", () => {
  for (const value of ["https://buy.polar.sh/aperture-pro", "https://buy.polar.sh/aperture-team"]) {
    assert.equal(publicCheckoutUrl(value), value);
    assert.equal(confirmedPricingCheckout({ ...absent, sales: false }), false);
    // Parsing an HTTPS address supplies no CTA generator or checkout URL map.
    assert.deepEqual(Object.keys(checkoutUrls).sort(), ["publicCheckoutUrl"]);
  }
});

test("malformed static values stay unset and no static checkout configuration is read", () => {
  for (const value of ["http://localhost/pro", "  "]) {
    assert.equal(publicCheckoutUrl(value), undefined);
    assert.equal(confirmedPricingCheckout(absent), false);
  }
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

test("default deployment cannot expose a static CTA; verified purchases use account-bound server entry points", () => {
  assert.equal(confirmedPricingCheckout(absent), false);
  assert.equal(confirmedPricingCheckout({ ...absent, sales: true }), true);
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
