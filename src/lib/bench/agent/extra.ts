import type { AgentTask } from "./tasks.ts";

/** Additional real-model tasks. Only the request and initial fixture go to the model. */
function helper(
  fixture: AgentTask["fixture"],
  name: string,
  args: string,
  request: string,
  answer: string,
  mistake: string,
  cases: [unknown[], unknown][],
): AgentTask {
  const path = "src/" + name + ".ts";
  const node = fixture === "string-kit";
  const shop = fixture === "shop-ui";
  const testPath = node
    ? "test/accept.test.ts"
    : shop
      ? "src/accept.test.ts"
      : "tests/accept.test.ts";
  const imports = node
    ? 'import { test } from "node:test"; import assert from "node:assert/strict";'
    : 'import { it, expect } from "vitest";';
  const checks = cases.map(([input, expected]) => {
    const call = name + "(" + input.map((value) => JSON.stringify(value)).join(", ") + ")";
    const want = JSON.stringify(expected);
    return node ? `assert.equal(${call}, ${want});` : `expect(${call}).toEqual(${want});`;
  });
  const edit = (body: string) => ({
    path,
    search: "",
    replace: `export function ${name}(${args}) { return ${body}; }\n`,
  });
  return {
    id: name,
    fixture,
    ask: `Add ${path} with a named export ${name}(${args}). ${request}.`,
    accept: {
      [testPath]: `${imports}
import { ${name} } from "${shop ? "./" : "../src/"}${name}.ts";
${node ? "test" : "it"}("accept: ${name}", () => {
${checks.join("\n")}
});
`,
    },
    solution: { edits: [edit(answer)] },
    wrong: [edit(mistake)],
  };
}
export const EXTRA_TASKS: AgentTask[] = [
  helper(
    "string-kit",
    "initials",
    "s:string",
    "Uppercase the first character of each whitespace-separated word",
    's.trim().split(/\\s+/).map(w=>w.charAt(0)).join("").toUpperCase()',
    's.split(" ").map(w=>w.charAt(0)).join("")',
    [
      [[" ada\tLovelace "], "AL"],
      [[""], ""],
      [["a b c"], "ABC"],
    ],
  ),
  helper(
    "string-kit",
    "reversePoints",
    "s:string",
    "Reverse Unicode code points",
    'Array.from(s).reverse().join("")',
    's.split("").reverse().join("")',
    [
      [["a😀"], "😀a"],
      [["abc"], "cba"],
      [[""], ""],
    ],
  ),
  helper(
    "string-kit",
    "maskTail",
    "s:string",
    "Replace every character except the last four with * (ASCII input)",
    '"*".repeat(Math.max(0,s.length-4))+s.slice(-4)',
    '"****"+s.slice(-4)',
    [
      [["abc"], "abc"],
      [["12345"], "*2345"],
      [[""], ""],
    ],
  ),
  helper(
    "string-kit",
    "wordCount",
    "s:string",
    "Count whitespace-separated words",
    "s.match(/\\S+/g)?.length ?? 0",
    "s.trim().split(/\\s+/).length",
    [
      [["   "], 0],
      [["a b\tc"], 3],
      [["one"], 1],
    ],
  ),
  helper(
    "string-kit",
    "escapeHtml",
    "s:string",
    "Escape &, < and > as &amp; &lt; and &gt; once, leaving quotes alone",
    's.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")',
    's.replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/&/g,"&amp;")',
    [
      [["<&>"], "&lt;&amp;&gt;"],
      [['"'], '"'],
      [["&&"], "&amp;&amp;"],
    ],
  ),
  helper(
    "string-kit",
    "normalizeLines",
    "s:string",
    "Convert CRLF and bare CR to LF",
    's.replace(/\\r\\n?/g,"\\n")',
    's.replace(/\\r\\n/g,"\\n")',
    [
      [["a\rb\r\n"], "a\nb\n"],
      [["\n"], "\n"],
      [[""], ""],
    ],
  ),
  helper(
    "string-kit",
    "firstLine",
    "s:string",
    "Return the first line before LF, CRLF or CR",
    's.split(/[\\r\\n]/)[0] ?? ""',
    's.split("\\n")[0]',
    [
      [["abc\r\nz"], "abc"],
      [["\na"], ""],
      [["ok"], "ok"],
    ],
  ),
  helper(
    "string-kit",
    "extension",
    "s:string",
    "Return the lowercase final extension without dot of a filename, ignoring a leading dot",
    's.lastIndexOf(".")>0?s.slice(s.lastIndexOf(".")+1).toLowerCase():""',
    's.split(".").pop()?.toLowerCase()',
    [
      [[".env"], ""],
      [["a.tar.GZ"], "gz"],
      [["README"], ""],
    ],
  ),
  helper(
    "string-kit",
    "stripPrefix",
    "s:string,p:string",
    "Remove one literal prefix p only if present at the start",
    "s.startsWith(p)?s.slice(p.length):s",
    's.replace(p,"")',
    [
      [["a.b", "."], "a.b"],
      [["xxa", "x"], "xa"],
      [["ab", "ab"], ""],
    ],
  ),
  helper(
    "string-kit",
    "containsWord",
    "s:string,w:string",
    "Check if w occurs as an entire whitespace-delimited word ignoring case; w is nonempty",
    "s.toLowerCase().split(/\\s+/).includes(w.toLowerCase())",
    "s.toLowerCase().includes(w.toLowerCase())",
    [
      [["catch", "cat"], false],
      [["A\tCat", "cat"], true],
      [["", "x"], false],
    ],
  ),
  helper(
    "string-kit",
    "csvField",
    "s:string",
    "Quote fields containing commas, quotes, CR or LF and double inner quotes; otherwise leave unchanged",
    "/[,\"\\r\\n]/.test(s)?'\"'+s.replace(/\"/g,'\"\"')+'\"':s",
    "s.includes(\",\")?'\"'+s+'\"':s",
    [
      [['a"b'], '"a""b"'],
      [["x,y"], '"x,y"'],
      [["a"], "a"],
      [["\n"], '"\n"'],
    ],
  ),
  helper(
    "string-kit",
    "countMatches",
    "s:string,q:string",
    "Count nonoverlapping literal matches of q; empty q gives zero",
    "q?s.split(q).length-1:0",
    "s.split(q).length-1",
    [
      [["aaa", "aa"], 1],
      [["ab", ""], 0],
      [["a.b.c", "."], 2],
    ],
  ),
  helper(
    "string-kit",
    "truncate",
    "s:string,n:number",
    "Limit ASCII text to n characters including a single … when cut; n is nonnegative",
    's.length<=n?s:n?s.slice(0,n-1)+"…":""',
    's.length<=n?s:s.slice(0,n)+"…"',
    [
      [["abcd", 3], "ab…"],
      [["a", 0], ""],
      [["abc", 3], "abc"],
    ],
  ),
  helper(
    "string-kit",
    "palindrome",
    "s:string",
    "Test palindrome ignoring case and all non-ASCII-alphanumeric characters; empty qualifies",
    '((v:string)=>v===v.split("").reverse().join(""))(s.replace(/[^a-z0-9]/gi,"").toLowerCase())',
    's===s.split("").reverse().join("")',
    [
      [["A-b a"], true],
      [["12"], false],
      [[""], true],
    ],
  ),
  helper(
    "shop-ui",
    "lineTotal",
    "cents:number,qty:number",
    "Multiply unit cents by quantity, treating negative quantities as zero",
    "cents*Math.max(qty,0)",
    "cents*qty",
    [
      [[10, -2], 0],
      [[25, 4], 100],
      [[5, 0], 0],
    ],
  ),
  helper(
    "shop-ui",
    "discount",
    "cents:number,pct:number",
    "Return whole cents after an integer percent discount, rounding the remaining amount to nearest cent with ties up",
    "Math.round(cents*(100-pct)/100)",
    "cents-Math.round(cents*pct/100)",
    [
      [[101, 50], 51],
      [[200, 100], 0],
      [[99, 0], 99],
    ],
  ),
  helper(
    "shop-ui",
    "shipping",
    "subtotal:number,threshold:number,fee:number",
    "Charge fee below threshold and zero at or above it",
    "subtotal>=threshold?0:fee",
    "subtotal>threshold?0:fee",
    [
      [[100, 100, 8], 0],
      [[99, 100, 8], 8],
      [[101, 100, 8], 0],
    ],
  ),
  helper(
    "shop-ui",
    "packCount",
    "qty:number,size:number",
    "Return minimum packs to cover nonnegative qty with positive pack size",
    "Math.ceil(qty/size)",
    "Math.floor(qty/size)",
    [
      [[5, 2], 3],
      [[0, 4], 0],
      [[6, 3], 2],
    ],
  ),
  helper(
    "shop-ui",
    "stockLeft",
    "stock:number,reserved:number",
    "Subtract reservations with a floor of zero",
    "Math.max(0,stock-reserved)",
    "stock-reserved",
    [
      [[2, 5], 0],
      [[9, 4], 5],
      [[3, 3], 0],
    ],
  ),
  helper(
    "shop-ui",
    "splitBill",
    "cents:number,n:number",
    "Split nonnegative cents among n positive shares, giving leftover cents one each to earliest shares",
    "Array.from({length:n},(_,i)=>Math.floor(cents/n)+(i<cents%n?1:0))",
    "Array(n).fill(Math.floor(cents/n))",
    [
      [
        [10, 3],
        [4, 3, 3],
      ],
      [
        [1, 3],
        [1, 0, 0],
      ],
      [
        [6, 2],
        [3, 3],
      ],
    ],
  ),
  helper(
    "shop-ui",
    "cheapest",
    "prices:number[]",
    "Return lowest price or null for no prices",
    "prices.length?Math.min(...prices):null",
    "Math.min(...prices)",
    [
      [[[]], null],
      [[[25, 0, 3]], 0],
      [[[4]], 4],
    ],
  ),
  helper(
    "shop-ui",
    "coupon",
    "code:string",
    "Validate exactly two uppercase ASCII letters followed by four digits without trimming",
    "/^[A-Z]{2}[0-9]{4}$/.test(code)",
    "/^[A-Z]{2}[0-9]{4}$/i.test(code)",
    [
      [["AB1234"], true],
      [["ab1234"], false],
      [["AB12345"], false],
    ],
  ),
  helper(
    "shop-ui",
    "subtotal",
    "items:{price:number,qty:number}[]",
    "Sum price times qty over all cart entries",
    "items.reduce((n,x)=>n+x.price*x.qty,0)",
    "items.reduce((n,x)=>n+x.price,0)",
    [
      [[[]], 0],
      [
        [
          [
            { price: 10, qty: 2 },
            { price: 3, qty: 0 },
          ],
        ],
        20,
      ],
      [[[{ price: 5, qty: 1 }]], 5],
    ],
  ),
  helper(
    "shop-ui",
    "inRange",
    "prices:number[],lo:number,hi:number",
    "Keep prices within inclusive bounds in original order",
    "prices.filter(p=>lo<=p&&p<=hi)",
    "prices.filter(p=>lo<p&&p<hi)",
    [
      [
        [[5, 2, 6, 3, 1], 2, 5],
        [5, 2, 3],
      ],
      [[[], 1, 2], []],
      [[[2], 2, 2], [2]],
    ],
  ),
  helper(
    "shop-ui",
    "skuList",
    "ids:string[]",
    "Return distinct case-sensitive SKUs in first appearance order",
    "[...new Set(ids)]",
    "[...new Set(ids)].sort()",
    [
      [[["b", "a", "b", "B"]], ["b", "a", "B"]],
      [[[]], []],
      [[["x", "x"]], ["x"]],
    ],
  ),
  helper(
    "shop-ui",
    "dollars",
    "cents:number",
    "Format nonnegative integer cents as $ followed by dollars with exactly two decimals",
    '"$"+(cents/100).toFixed(2)',
    '"$"+cents/100',
    [
      [[5], "$0.05"],
      [[100], "$1.00"],
      [[0], "$0.00"],
    ],
  ),
  helper(
    "harbor-api",
    "pageOffset",
    "page:number,size:number",
    "Convert a one-based integer page to an offset, clamping pages below one",
    "Math.max(0,page-1)*size",
    "page*size",
    [
      [[1, 10], 0],
      [[3, 5], 10],
      [[-1, 4], 0],
    ],
  ),
  helper(
    "harbor-api",
    "parseFlag",
    "value:string",
    "Parse true and false ignoring case, returning null for other strings",
    '/^(true|false)$/i.test(value)?value.toLowerCase()==="true":null',
    'value.toLowerCase()==="true"',
    [
      [["False"], false],
      [["TRUE"], true],
      [["1"], null],
    ],
  ),
  helper(
    "harbor-api",
    "validPort",
    "s:string",
    "Accept only unsigned decimal strings for ports 1 through 65535, allowing leading zeros",
    "/^\\d+$/.test(s)&&Number(s)>=1&&Number(s)<=65535",
    "Number(s)>0&&Number(s)<=65535",
    [
      [["1.2"], false],
      [["65535"], true],
      [["65536"], false],
      [["0"], false],
      [["01"], true],
    ],
  ),
  helper(
    "harbor-api",
    "routeParts",
    "path:string",
    "Split a pathname on slashes and discard empty segments",
    'path.split("/").filter(Boolean)',
    'path.split("/").slice(1)',
    [
      [["/a//b/"], ["a", "b"]],
      [["/"], []],
      [["x"], ["x"]],
    ],
  ),
  helper(
    "harbor-api",
    "cacheSeconds",
    "ttl:number,age:number",
    "Return remaining whole seconds rounded down, never negative",
    "Math.max(0,Math.floor(ttl-age))",
    "Math.max(0,Math.ceil(ttl-age))",
    [
      [[10, 1.2], 8],
      [[1, 5], 0],
      [[3, 0], 3],
    ],
  ),
  helper(
    "harbor-api",
    "isSuccess",
    "status:number",
    "Classify HTTP 2xx statuses as successful",
    "status>=200&&status<300",
    "status>=200&&status<=300",
    [
      [[200], true],
      [[299], true],
      [[300], false],
      [[199], false],
    ],
  ),
  helper(
    "harbor-api",
    "retryDelay",
    "attempt:number,cap:number",
    "Return 100 milliseconds doubled per zero-based attempt, capped at cap milliseconds",
    "Math.min(cap,100*2**attempt)",
    "100*2**attempt",
    [
      [[0, 500], 100],
      [[2, 500], 400],
      [[4, 500], 500],
    ],
  ),
  helper(
    "harbor-api",
    "batch",
    "ids:number[],size:number",
    "Split IDs into consecutive groups of positive size, keeping any trailing partial group",
    "Array.from({length:Math.ceil(ids.length/size)},(_,i)=>ids.slice(i*size,(i+1)*size))",
    "Array.from({length:Math.floor(ids.length/size)},(_,i)=>ids.slice(i*size,(i+1)*size))",
    [
      [
        [[1, 2, 3], 2],
        [[1, 2], [3]],
      ],
      [[[], 3], []],
      [[[4], 1], [[4]]],
    ],
  ),
  helper(
    "harbor-api",
    "mediaType",
    "header:string",
    "Lowercase and trim the part before the first semicolon",
    '(header.split(";")[0]??"").trim().toLowerCase()',
    "header.trim().toLowerCase()",
    [
      [[" Text/PLAIN ; charset=utf-8"], "text/plain"],
      [[""], ""],
      [[" X "], "x"],
    ],
  ),
  helper(
    "harbor-api",
    "latestId",
    "ids:number[]",
    "Return highest numeric ID or null for empty input",
    "ids.length?Math.max(...ids):null",
    "ids.at(-1)??null",
    [
      [[[3, 11, 2]], 11],
      [[[]], null],
      [[[0]], 0],
    ],
  ),
  helper(
    "harbor-api",
    "encodePath",
    "parts:string[]",
    "Encode each path segment using encodeURIComponent and join with / without a leading slash",
    'parts.map(p=>encodeURIComponent(p)).join("/")',
    'encodeURIComponent(parts.join("/"))',
    [
      [[["a b", "c/d"]], "a%20b/c%2Fd"],
      [[[]], ""],
      [[["?"]], "%3F"],
    ],
  ),
  helper(
    "harbor-api",
    "pendingIds",
    "ids:number[],done:number[]",
    "Return IDs absent from done, preserving order and duplicates",
    "ids.filter(i=>!done.includes(i))",
    "[...new Set(ids)].filter(i=>!done.includes(i))",
    [
      [
        [[3, 2, 3], [2]],
        [3, 3],
      ],
      [[[], []], []],
      [[[1], [1]], []],
    ],
  ),
];
