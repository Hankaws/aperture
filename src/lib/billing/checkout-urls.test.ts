import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_CHECKOUT_URLS, planCheckoutCta, publicCheckoutUrl } from "./checkout-urls.ts";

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

test("with no checkout URL the button says Checkout opening soon", () => {
  const urls = { pro: undefined, team: undefined };
  assert.deepEqual(planCheckoutCta("pro", "Get Pro", urls), {
    kind: "soon",
    label: "Checkout opening soon",
  });
  assert.deepEqual(planCheckoutCta("team", "Get Team", urls), {
    kind: "soon",
    label: "Checkout opening soon",
  });
});

test("with a checkout URL the button is a link to it", () => {
  const urls = {
    pro: "https://buy.polar.sh/aperture-pro",
    team: "https://buy.polar.sh/aperture-team",
  };
  assert.deepEqual(planCheckoutCta("pro", "Get Pro", urls), {
    kind: "link",
    label: "Get Pro",
    href: "https://buy.polar.sh/aperture-pro",
  });
  assert.deepEqual(planCheckoutCta("team", "Get Team", urls), {
    kind: "link",
    label: "Get Team",
    href: "https://buy.polar.sh/aperture-team",
  });
});

test("a non-https value in the map is treated as unset, not as a link", () => {
  const urls = { pro: "http://localhost/pro", team: "  " };
  assert.equal(planCheckoutCta("pro", "Get Pro", urls).kind, "soon");
  assert.equal(planCheckoutCta("team", "Get Team", urls).kind, "soon");
});

test("this deployment has no live checkout URLs plugged in yet", () => {
  assert.equal(PLAN_CHECKOUT_URLS.pro, undefined);
  assert.equal(PLAN_CHECKOUT_URLS.team, undefined);
  assert.equal(planCheckoutCta("pro", "Get Pro").kind, "soon");
  assert.equal(planCheckoutCta("team", "Get Team").kind, "soon");
});
