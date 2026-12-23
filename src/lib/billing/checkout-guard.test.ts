import assert from "node:assert/strict";
import test from "node:test";
import {
  checkoutDecision,
  settleBillingForDeletion,
  type OwnedCheckout,
} from "./checkout-guard.ts";

const state = (status: string, subscriptionId: string | null = null): OwnedCheckout => ({
  status,
  subscriptionId,
  url: "https://example.test/pay",
});

test("only a closed checkout or a reconciled canceled subscription permits a new charge", () => {
  for (const status of ["draft", "ready"]) {
    assert.equal(checkoutDecision(state(status), true, null), "reuse");
    assert.equal(checkoutDecision(state(status), false, null), "cancel");
    assert.equal(checkoutDecision({ ...state(status), url: null }, true, null), "cancel");
  }
  assert.equal(checkoutDecision(state("canceled"), false, null), "new");
  assert.equal(checkoutDecision(state("completed", "old"), false, "old"), "new");
  for (const status of ["completed", "paid", "billed", "past_due", "unknown"]) {
    assert.equal(checkoutDecision(state(status, "other"), true, "old"), "wait");
  }
});

test("deletion closes an open checkout before canceling the existing subscription", async () => {
  const calls: string[] = [];
  await settleBillingForDeletion(
    { billing_checkout_txn: "txn", billing_subscription_id: "sub" },
    {
      checkout: async (id) => {
        calls.push("read:" + id);
        return state("ready");
      },
      cancelCheckout: async (id) => {
        calls.push("cancel:" + id);
      },
      cancelSubscription: async (id) => {
        calls.push("cancel:" + id);
      },
    },
  );
  assert.deepEqual(calls, ["read:txn", "cancel:txn", "cancel:sub"]);
});

test("deletion reconciles a completed checkout even without a local subscription event", async () => {
  for (const existing of [null, "same", "different"]) {
    const calls: string[] = [];
    await settleBillingForDeletion(
      { billing_checkout_txn: "txn", billing_subscription_id: existing },
      {
        checkout: async () => state("completed", "same"),
        cancelCheckout: async () => assert.fail("completed transaction cannot be canceled"),
        cancelSubscription: async (id) => {
          calls.push(id);
        },
      },
    );
    assert.deepEqual(calls, existing === "different" ? ["different", "same"] : ["same"]);
  }
});

test("uncertain checkout or failed cancellation refuses deletion", async () => {
  for (const status of ["paid", "completed", "past_due", "unknown"]) {
    await assert.rejects(
      settleBillingForDeletion(
        { billing_checkout_txn: "txn", billing_subscription_id: "sub" },
        {
          checkout: async () => state(status),
          cancelCheckout: async () => assert.fail("not open"),
          cancelSubscription: async () => assert.fail("unsettled checkout"),
        },
      ),
      /still being processed/,
    );
  }
  await assert.rejects(
    settleBillingForDeletion(
      { billing_checkout_txn: "txn", billing_subscription_id: "sub" },
      {
        checkout: async () => state("ready"),
        cancelCheckout: async () => {
          throw Error("offline");
        },
        cancelSubscription: async () => assert.fail("checkout cancellation unresolved"),
      },
    ),
    /offline/,
  );
});
