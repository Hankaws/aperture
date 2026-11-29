import assert from "node:assert/strict";
import { test } from "node:test";
import { listOpenPulls, parseOpenPullsPage, type OpenPullsGet } from "./open-pulls.ts";

const PAGE = `
<html>
  <a href="/acme/shop/pull/12" class="Link--primary">Fix the cart total</a>
  <a href="https://github.com/acme/shop/pull/15/files">Add a dark theme</a>
  <a href="/acme/shop/issues/9">Not a pull request</a>
  <script type="application/json">{"number":18,"title":"Docs typo","url":"https://github.com/acme/shop/pull/18"}</script>
</html>
`;

test("the public pulls page yields numbers and titles, not files", () => {
  const pulls = parseOpenPullsPage(PAGE, "acme", "shop");
  assert.deepEqual(
    pulls.map((row) => [row.number, row.title, row.files]),
    [
      [12, "Fix the cart total", []],
      [15, "Add a dark theme", []],
      [18, "Docs typo", []],
    ],
  );
  assert.deepEqual(parseOpenPullsPage("<html>nothing</html>", "acme", "shop"), []);
});

test("with a token, the API listing includes each pull request's files and skips this one", async () => {
  const auth: string[] = [];
  const get: OpenPullsGet = async (url, headers) => {
    if (headers?.Authorization) auth.push(headers.Authorization);
    if (url.includes("/pulls?") && !url.includes("/files")) {
      return {
        status: 200,
        text: JSON.stringify([
          { number: 10, title: "This one", body: "mine" },
          { number: 8, title: "Fix cart total rounding", body: "Fixes #12" },
        ]),
      };
    }
    if (url.endsWith("/pulls/8/files?per_page=100")) {
      return {
        status: 200,
        text: JSON.stringify([{ filename: "src/cart.ts" }, { filename: "src/price.ts" }]),
      };
    }
    return { status: 404, text: "[]" };
  };
  const result = await listOpenPulls({
    repo: "acme/shop",
    except: 10,
    token: "t0k",
    get,
  });
  assert.ok("pulls" in result);
  assert.equal(result.source, "api");
  assert.deepEqual(result.pulls, [
    {
      number: 8,
      title: "Fix cart total rounding",
      body: "Fixes #12",
      files: ["src/cart.ts", "src/price.ts"],
    },
  ]);
  assert.deepEqual(auth, ["Bearer t0k", "Bearer t0k"]);
});

test("without a token, the public page is used and a failed fetch is an error, not an empty list", async () => {
  const page = await listOpenPulls({
    repo: "acme/shop",
    except: 12,
    get: async () => ({ status: 200, text: PAGE }),
  });
  assert.ok("pulls" in page);
  assert.equal(page.source, "page");
  assert.deepEqual(
    page.pulls.map((row) => row.number),
    [15, 18],
  );
  const failed = await listOpenPulls({
    repo: "acme/shop",
    except: 1,
    get: async () => null,
  });
  assert.ok("error" in failed);
});
