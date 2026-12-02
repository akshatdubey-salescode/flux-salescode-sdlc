// Run: ./node_modules/.bin/tsx --test "src/lib/external-api/issues-params.test.ts"
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIssuesQuery, ISSUES_DEFAULT_PAGE_SIZE } from "./issues-params";

const parse = (qs: string) => parseIssuesQuery(new URLSearchParams(qs));

test("defaults with only a project", () => {
  const r = parse("project=PROM");
  assert.ok(r.ok);
  assert.equal(r.query.project, "PROM");
  assert.deepEqual(r.query.filters, {
    q: "",
    statusList: [],
    priorityList: [],
    assigneeList: [],
    reporterList: [],
    issueTypeList: [],
    labelsList: [],
    dateFrom: "",
    dateTo: "",
    deliveryDateFrom: "",
    deliveryDateTo: "",
    sortBy: "updated",
    sortDir: "desc",
    pageSize: ISSUES_DEFAULT_PAGE_SIZE,
    page: 1,
  });
});

test("parses every filter", () => {
  const r = parse(
    "project=PROM&q=login&status=To%20Do,In%20Progress&priority=High&assignee=a%40x.ai&reporter=b%40x.ai&issueType=Bug,Story&labels=ui&dateFrom=2026-01-01&dateTo=2026-06-30&deliveryDateFrom=2026-07-01&deliveryDateTo=2026-07-31&sortBy=created&sortDir=asc&pageSize=100&page=3"
  );
  assert.ok(r.ok);
  const f = r.query.filters;
  assert.equal(f.q, "login");
  assert.deepEqual(f.statusList, ["To Do", "In Progress"]);
  assert.deepEqual(f.issueTypeList, ["Bug", "Story"]);
  assert.equal(f.dateTo, "2026-06-30");
  assert.equal(f.sortBy, "created");
  assert.equal(f.sortDir, "asc");
  assert.equal(f.pageSize, 100);
  assert.equal(f.page, 3);
});

test("rejects bad input with a message naming the parameter", () => {
  const cases: [string, string][] = [
    ["", "'project'"],
    ["project=PROM,SC", "'project'"],
    ["project=PROM&dateFrom=2026-02-30", "'dateFrom'"],
    ["project=PROM&dateTo=yesterday", "'dateTo'"],
    ["project=PROM&dateFrom=2026-02-01&dateTo=2026-01-01", "'dateFrom'"],
    ["project=PROM&sortBy=rank", "'sortBy'"],
    ["project=PROM&sortDir=up", "'sortDir'"],
    ["project=PROM&pageSize=0", "'pageSize'"],
    ["project=PROM&pageSize=201", "'pageSize'"],
    ["project=PROM&pageSize=abc", "'pageSize'"],
    ["project=PROM&page=0", "'page'"],
    ["project=PROM&page=-1", "'page'"],
  ];
  for (const [qs, needle] of cases) {
    const r = parse(qs);
    assert.ok(!r.ok, qs);
    assert.ok(r.message.includes(needle), `${qs}: ${r.message}`);
  }
});
