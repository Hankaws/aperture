import assert from "node:assert/strict";
import test from "node:test";
import { namedHeader, signInAddress, visitorAddress, visitorReport } from "./visitor-address.ts";

const key = Buffer.alloc(32, 7);
const address = (headers: Record<string, string>, named: string | null = null) =>
  visitorAddress(new Headers(headers), named)?.address;

test("the address is in x-forwarded-for, or in x-real-ip where that is not there", () => {
  assert.deepEqual(visitorAddress(new Headers({ "x-forwarded-for": "203.0.113.9" }), null), {
    header: "x-forwarded-for",
    address: "203.0.113.9",
  });
  assert.equal(address({ "x-forwarded-for": "203.0.113.9, 198.51.100.1" }), "203.0.113.9");
  assert.equal(address({ "x-real-ip": "203.0.113.9" }), "203.0.113.9");
  assert.equal(address({}), undefined);
});

test("the header that the setting names comes first, and the usual ones stay for a request without it", () => {
  const behind = { "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "203.0.113.9" };
  assert.equal(address(behind), "198.51.100.1");
  assert.equal(address(behind, "cf-connecting-ip"), "203.0.113.9");
  assert.equal(address({ "x-forwarded-for": "198.51.100.1" }, "cf-connecting-ip"), "198.51.100.1");
});

test("the setting is a header's name, in any case, and anything else is as if it were not set", () => {
  assert.equal(namedHeader(" CF-Connecting-IP "), "cf-connecting-ip");
  for (const nothing of ["", " ", "cf connecting ip", "x:y", undefined])
    assert.equal(namedHeader(nothing), null, String(nothing));
  assert.deepEqual(signInAddress(null), {});
  assert.deepEqual(signInAddress("cf-connecting-ip"), {
    ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
  });
});

test("one line with IPv6 counts as one visitor, however many addresses it uses", () => {
  const line = address({ "x-real-ip": "2001:db8:1:2::1" });
  assert.equal(line, "2001:db8:1:2::/64");
  for (const same of ["2001:DB8:1:2:ffff::2", "2001:0db8:0001:0002:3:4:5:6", "2001:db8:1:2:3::"])
    assert.equal(address({ "x-real-ip": same }), line, same);
  assert.notEqual(address({ "x-real-ip": "2001:db8:1:3::1" }), line);
  assert.equal(address({ "x-real-ip": "::1" }), "0:0:0:0::/64");
  assert.equal(address({ "x-real-ip": "fe80::1%eth0" }), "fe80:0:0:0::/64");
  // The same visitor, as a server that speaks IPv6 writes an IPv4 address.
  assert.equal(address({ "x-real-ip": "::ffff:203.0.113.9" }), "203.0.113.9");
  assert.equal(address({ "x-real-ip": "::ffff:cb00:7109" }), "203.0.113.9");
});

test("a port is left out, and what is no address is passed over", () => {
  assert.equal(address({ "x-forwarded-for": "203.0.113.9:51234" }), "203.0.113.9");
  assert.equal(address({ "x-forwarded-for": "[2001:db8::1]:443" }), "2001:db8:0:0::/64");
  for (const nothing of [
    "unknown",
    "_hidden",
    "203.0.113",
    "203.0.113.900",
    " , 203.0.113.9",
    "::x",
  ])
    assert.equal(
      address({ "x-forwarded-for": nothing, "x-real-ip": "198.51.100.1" }),
      "198.51.100.1",
      nothing,
    );
});

test("the health page names the header, and others with another address, but never an address", () => {
  const headers = {
    host: "192.0.2.80:8080",
    "x-forwarded-host": "192.0.2.80",
    "x-forwarded-for": "198.51.100.1",
    "x-real-ip": "198.51.100.1",
    "x-vercel-forwarded-for": "198.51.100.1",
    "cf-connecting-ip": "203.0.113.9",
    "cf-ray": "9b1c2d3e4f5a6b7c-LHR",
    "content-length": "12",
    "user-agent": "curl/8.5.0",
  };
  const report = visitorReport(new Headers(headers), key, null);
  assert.deepEqual(
    { ...report, code: null },
    { header: "x-forwarded-for", code: null, others: ["cf-connecting-ip"] },
  );
  assert.match(report.code!, /^[0-9a-f]{8}$/);
  assert.doesNotMatch(JSON.stringify(report), /198\.51|203\.0/);
  // Once the setting names it, the others are those of the server in front.
  assert.deepEqual(visitorReport(new Headers(headers), key, "cf-connecting-ip").others, [
    "x-forwarded-for",
    "x-real-ip",
    "x-vercel-forwarded-for",
  ]);
  assert.deepEqual(visitorReport(new Headers({ host: "127.0.0.1:8080" }), key, null), {
    header: null,
    code: null,
    others: [],
  });
});

test("the code stands for the address in the header that is read", () => {
  const code = (own: string, named: string | null, secret = key) =>
    visitorReport(
      new Headers({ "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": own }),
      secret,
      named,
    ).code;
  assert.equal(code("203.0.113.9", null), code("203.0.113.10", null));
  const told = code("203.0.113.9", "cf-connecting-ip");
  assert.notEqual(told, code("203.0.113.10", "cf-connecting-ip"));
  assert.equal(told, code("203.0.113.9", "cf-connecting-ip"), "the same visitor keeps the code");
  assert.notEqual(told, code("203.0.113.9", "cf-connecting-ip", Buffer.alloc(32, 8)));
});
