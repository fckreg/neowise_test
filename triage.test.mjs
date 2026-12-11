import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "./server.mjs";

let server;
let base;

before(async () => {
  server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve, reject) => {
  server.close((error) => (error ? reject(error) : resolve()));
}));

async function post(body, { raw = false } = {}) {
  const response = await fetch(`${base}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("пустой и битый ввод отклоняется", async () => {
  for (const body of [{ text: "" }, { text: "   " }, {}, { text: 12 }, { text: null }]) {
    const result = await post(body);
    assert.deepEqual(result, { status: 400, body: { status: "invalid_input" } });
  }
  const broken = await post("{", { raw: true });
  assert.deepEqual(broken, { status: 400, body: { status: "invalid_input" } });
});

test("обычная заявка получает тему и черновик", async () => {
  const delivery = await post({ text: "Где доставка заказа?" });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.body.status, "ready");
  assert.equal(delivery.body.topic, "delivery");
  assert.equal(typeof delivery.body.draft, "string");
  assert.notEqual(delivery.body.draft.trim(), "");

  const pricing = await post({ text: "Какая цена?" });
  assert.equal(pricing.body.topic, "pricing");
});

test("сбой имитатора переводит заявку на ручной разбор", async () => {
  const cases = ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"];
  for (const text of cases) {
    const started = Date.now();
    const result = await post({ text });
    const elapsed = Date.now() - started;
    assert.deepEqual(result, {
      status: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    if (text === "[timeout]") assert.ok(elapsed < 1000, `ожидание ${elapsed} мс дольше лимита`);
  }
});
