import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmedPricingCheckout, createBillingActionFence } from "./checkout-availability.ts";

const open = {
  sales: true,
  pending: false,
  signedIn: true,
  accountSales: true,
  accountFresh: true,
};

test("only an explicit true public read and a resolved session can offer paid checkout", () => {
  assert.equal(confirmedPricingCheckout(open), true);
  for (const sales of [false, undefined, null, "true", 1, {}, []]) {
    assert.equal(confirmedPricingCheckout({ ...open, sales }), false);
  }
  assert.equal(confirmedPricingCheckout({ ...open, pending: true }), false);
});

test("an old or unknown signed-in account must not override sales availability", () => {
  for (const accountSales of [false, undefined, null, "true", 1, {}, []]) {
    assert.equal(confirmedPricingCheckout({ ...open, accountSales }), false);
  }
  assert.equal(confirmedPricingCheckout({ ...open, accountFresh: false }), false);
  assert.equal(confirmedPricingCheckout({ ...open, sales: false, accountSales: true }), false);
});

test("signed out, only confirmed public availability may offer a sign-in path", () => {
  const signedOut = { ...open, signedIn: false, accountSales: undefined, accountFresh: false };
  assert.equal(confirmedPricingCheckout(signedOut), true);
  assert.equal(confirmedPricingCheckout({ ...signedOut, sales: undefined }), false);
  assert.equal(confirmedPricingCheckout({ ...signedOut, pending: true }), false);
});

test("a checkout click is claimed synchronously until it settles", () => {
  const fence = createBillingActionFence();
  assert.equal(fence.begin(), null);
  const close = fence.open();
  const request = fence.begin();
  assert.ok(request);
  assert.equal(request.current(), true);
  assert.equal(fence.begin(), null);
  request.finish();
  assert.equal(request.current(), false);
  const next = fence.begin();
  assert.ok(next);
  request.finish();
  assert.equal(next.current(), true);
  close();
  assert.equal(next.current(), false);
  next.finish();
  assert.equal(fence.begin(), null);
});

test("an old checkout cannot navigate after a new account or after sales closes and reopens", () => {
  const fence = createBillingActionFence();
  const closeA = fence.open();
  const requestA = fence.begin();
  assert.ok(requestA);
  closeA();
  const closeB = fence.open();
  assert.equal(requestA.current(), false);
  closeA(); // Retiring an older scope must not close the new one.
  requestA.finish();
  const requestB = fence.begin();
  assert.ok(requestB && requestB.current());
  closeB();
  fence.open();
  assert.equal(requestB.current(), false);
  requestB.finish();
  assert.ok(fence.begin()?.current());
});
