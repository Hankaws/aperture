/** Extension-only integrity guard for the dependency-free synthetic tests.
 * Lock the VM realm's ordinary assertion/runner intrinsics before loading the
 * candidate bundle. This is defense in depth, not a hostile-code sandbox. */
import { executeApart } from "../grade.ts";

export const INTRINSICS = [
  "Object",
  "Function",
  "Array",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "String",
  "Number",
  "Boolean",
  "BigInt",
  "Symbol",
  "RegExp",
  "Date",
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "EvalError",
  "URIError",
  "AggregateError",
  "Promise",
  "JSON",
  "Math",
  "Reflect",
  "Proxy",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Intl",
] as const;

// The isolated child creates a fresh vm context for each run. Freeze the reachable
// native data properties and prototypes without invoking getters, and make the
// global bindings non-writable. Keep the host and ordinary candidate objects
// mutable. No changes to the original suite, runtime bundle or browser runner.
const LOCK = `"use strict";(() => {
  "use strict";
  const global = globalThis;
  const { freeze, getPrototypeOf, getOwnPropertyDescriptor, defineProperty } = Object;
  const ownKeys = Reflect.ownKeys;
  const seen = new WeakSet();
  const lock = value => {
    if (value === null || (typeof value !== "object" && typeof value !== "function") || seen.has(value)) return;
    seen.add(value);
    lock(getPrototypeOf(value));
    for (const key of ownKeys(value)) {
      const property = getOwnPropertyDescriptor(value, key);
      if (!property) continue;
      if ("value" in property) lock(property.value);
      else { lock(property.get); lock(property.set); }
    }
    freeze(value);
  };
  for (const name of ${JSON.stringify(INTRINSICS)}) {
    const property = getOwnPropertyDescriptor(global, name);
    if (!property || !("value" in property)) continue;
    lock(property.value);
    defineProperty(global, name, { ...property, writable: false, configurable: false });
  }
  // Iterator/generator prototype objects are reached through instances, not
  // directly from the exported constructors' own properties.
  for (const iterator of [[][Symbol.iterator](), new Map().entries(), new Set().values(), ""[Symbol.iterator](), (function* () {})(), (async function* () {})()]) {
    lock(getPrototypeOf(iterator));
  }
})();\n`;

export function guardedExecuteApart(root: string): ReturnType<typeof executeApart> {
  const execute = executeApart(root);
  return (code, timeout) => execute(LOCK + code, timeout);
}
