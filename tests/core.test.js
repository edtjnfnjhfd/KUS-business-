import { test } from 'node:test';
import assert from 'node:assert/strict';
import { produce } from 'immer';
import { explode, consumptionFor, computeStock, bakePlan, accountBalances, customerStats, abc, shiftCash, payroll, periodRange, buildReport, labelComposition } from '../src/calc.js';
import { emptyState, demoState, stamp, mergeStates, normalize, COLLECTIONS } from '../src/store.js';

function base() {
  const s = emptyState();
  s.ingredients = [
    { id: 'flour', name: 'Борошно', category: 'Основа', baseUnit: 'g', packQty: 1000, packPrice: 40 },
    { id: 'egg', name: 'Яйця', category: 'Основа', baseUnit: 'pcs', packQty: 10, packPrice: 60 },
    { id: 'bag', name: 'Пакет', category: 'Пакування', baseUnit: 'pcs', packQty: 100, packPrice: 300 },
    { id: 'box', name: 'Коробка', category: 'Пакування', baseUnit: 'pcs', packQty: 10, packPrice: 100 },
  ];
  s.recipes = [
    { id: 'c', name: 'Cookie', yieldQty: 10, wastePct: 10, salePrice: 50, items: [
      { id: 'i1', type: 'ing', refId: 'flour', qty: 500 },
      { id: 'i2', type: 'ing', refId: 'egg', qty: 2 },
      { id: 'i3', type: 'ing', refId: 'bag', qty: 1, perPiece: true },
    ], extras: [] },
    { id: 'set', name: 'Box 4', yieldQty: 1, salePrice: 200, items: [
      { id: 'b1', type: 'rec', refId: 'c', qty: 4 },
      { id: 'b2', type: 'ing', refId: 'box', qty: 1 },
    ], extras: [] },
  ];
  return s;
}

test('explode: техкарта і набір → інгредієнти з втратами', () => {
  const s = base();
  const m = explode(s, 'c', 10);
  assert.equal(Math.round(m.get('flour')), 550); // 500 × 1.1
  assert.equal(m.get('bag'), 10);
  const box = explode(s, 'set', 1);
  assert.equal(Math.round(box.get('flour')), 220); // 4 печива × 50 г × 1.1
  assert.equal(box.get('bag'), 4);
  assert.equal(box.get('box'), 1);
});

test('склад: постачання − продажі + коригування', () => {
  const s = base();
  s.supplies = [{ id: 'sp', date: '2026-01-01T10:00:00Z', items: [{ ingredientId: 'flour', qty: 2000, total: 80 }] }];
  s.sales = [{ id: 's1', date: '2026-01-02T10:00:00Z', items: [{ recipeId: 'c', qty: 10, price: 50, cost: 5 }], consumption: consumptionFor(s, [{ recipeId: 'c', qty: 10 }]) }];
  s.adjustments = [{ id: 'a', date: '2026-01-03T10:00:00Z', type: 'writeoff', items: [{ ingredientId: 'flour', qty: -100 }] }];
  const st = computeStock(s);
  assert.equal(Math.round(st.get('flour')), 2000 - 550 - 100);
});

test('план випічки: цілі заміси і нестача', () => {
  const s = base();
  s.supplies = [{ id: 'sp', date: '2026-01-01', items: [{ ingredientId: 'flour', qty: 600 }, { ingredientId: 'bag', qty: 100 }, { ingredientId: 'egg', qty: 30 }, { ingredientId: 'box', qty: 10 }] }];
  const plan = bakePlan(s, new Map([['c', 5], ['set', 2]]), undefined, 1); // 5 + 8 = 13 печива → 2 заміси
  const row = plan.rows.find((r) => r.recipe.id === 'c');
  assert.equal(row.pieces, 13);
  assert.equal(row.batches, 2);
  assert.equal(row.spare, 7);
  const flour = plan.ingredients.find((x) => x.ing.id === 'flour');
  assert.equal(Math.round(flour.qty), 1100);
  assert.equal(Math.round(flour.short), 500);
  assert.equal(flour.packs, 1);
  const box = plan.ingredients.find((x) => x.ing.id === 'box');
  assert.equal(box.qty, 2);
});

test('рахунки: продажі, передоплата, борг, витрати, перекази', () => {
  const s = base();
  s.orders = [{ id: 'o', number: 1, status: 'done', prepaid: 100, prepaidAccount: 'card', createdAt: '2026-01-01' }];
  s.sales = [
    { id: 's1', date: '2026-01-02', payment: 'cash', items: [{ qty: 2, price: 50, cost: 5 }], discount: 0 },
    { id: 's2', date: '2026-01-02', payment: 'cash', orderId: 'o', prepaid: 100, items: [{ qty: 1, price: 200, cost: 20 }], discount: 0 },
    { id: 's3', date: '2026-01-02', payment: 'debt', customerId: 'k', items: [{ qty: 4, price: 70, cost: 7 }], discount: 0 },
  ];
  s.expenses = [{ id: 'e', date: '2026-01-02', amount: 30, accountId: 'cash', category: 'Інше' }];
  s.moneyMoves = [
    { id: 'm1', date: '2026-01-03', type: 'transfer', accountId: 'cash', toAccountId: 'transfer', amount: 50 },
    { id: 'm2', date: '2026-01-03', type: 'debtPayment', accountId: 'transfer', customerId: 'k', amount: 80 },
  ];
  const b = accountBalances(s);
  assert.equal(b.get('cash'), 100 + 100 - 30 - 50);
  assert.equal(b.get('card'), 100);
  assert.equal(b.get('transfer'), 130);
  assert.equal(customerStats(s, 'k').debt, 200);
});

test('зміна: очікувана готівка', () => {
  const s = base();
  s.sales = [{ id: 's1', date: '2026-01-02T12:00:00Z', payment: 'cash', items: [{ qty: 2, price: 50, cost: 5 }] }];
  const sh = { openedAt: '2026-01-02T08:00:00Z', closedAt: '2026-01-02T20:00:00Z', openingCash: 500 };
  assert.equal(shiftCash(s, sh).expected, 600);
});

test('ABC', () => {
  const r = abc([{ name: 'a', revenue: 800 }, { name: 'b', revenue: 150 }, { name: 'c', revenue: 50 }]);
  assert.deepEqual(r.map((x) => x.cls), ['A', 'B', 'C']);
});

test('бонуси клієнта', () => {
  const s = base();
  s.sales = [
    { id: '1', date: '2026-01-01', customerId: 'k', payment: 'cash', items: [{ qty: 1, price: 100, cost: 1 }], bonusEarned: 5 },
    { id: '2', date: '2026-01-02', customerId: 'k', payment: 'cash', items: [{ qty: 1, price: 100, cost: 1 }], discount: 3, bonusUsed: 3, bonusEarned: 4.85 },
  ];
  const st = customerStats(s, 'k');
  assert.equal(st.bonus, 6.85);
  assert.equal(st.spent, 197);
});

test('зарплата: ставка + % продажів − виплачене', () => {
  const s = base();
  s.employees = [{ id: 'e', name: 'Іра', ratePerShift: 500, salesPct: 5 }];
  s.shifts = [{ id: 'sh', employeeId: 'e', openedAt: new Date().toISOString(), closedAt: new Date().toISOString() }];
  s.sales = [{ id: '1', date: new Date().toISOString(), employeeId: 'e', items: [{ qty: 10, price: 100, cost: 10 }] }];
  s.moneyMoves = [{ id: 'm', type: 'salary', employeeId: 'e', accountId: 'cash', amount: -200, date: new Date().toISOString() }];
  const [p] = payroll(s, periodRange('month'));
  assert.equal(p.accrued, 550);
  assert.equal(p.due, 350);
  const rep = buildReport(s, periodRange('month'));
  assert.equal(rep.expenses, 200);
});

test('синхронізація: позначки змін, видалення і злиття', () => {
  const a0 = normalize(base());
  const a1 = stamp(a0, produce(a0, (d) => { d.ingredients[0].packPrice = 50; }), 1000);
  assert.equal(a1.ingredients[0]._u, 1000);
  assert.equal(a1.ingredients[1]._u, undefined);
  // інший пристрій: видалив яйця і додав клієнта
  const b1 = stamp(a0, produce(a0, (d) => { d.ingredients.splice(1, 1); d.customers.push({ id: 'k', name: 'Оля' }); }), 2000);
  assert.equal(b1.deleted.egg, 2000);
  const m = mergeStates(a1, b1);
  assert.equal(m.ingredients.find((i) => i.id === 'flour').packPrice, 50);
  assert.ok(!m.ingredients.some((i) => i.id === 'egg'));
  assert.equal(m.customers.length, 1);
  // новіша зміна перемагає
  const a2 = stamp(a1, produce(a1, (d) => { d.ingredients[0].packPrice = 60; }), 3000);
  assert.equal(mergeStates(b1, a2).ingredients.find((i) => i.id === 'flour').packPrice, 60);
});

test('демо-дані валідні, етикетка без пакування', () => {
  const s = demoState();
  const comp = labelComposition(s, s.recipes[0].id);
  assert.match(comp, /^Борошно/);
  assert.ok(!/Пакет|Наліпка/.test(comp));
});

test('доставка: окремий рядок чеку, транспорт у витратах, результат доставки', async () => {
  const { buildSale } = await import('../src/checkout.js');
  const { computeCosts, saleTotals } = await import('../src/calc.js');
  const s = base();
  s.settings.bonusPct = 10;
  const sale = buildSale(s, computeCosts(s), { items: [{ recipeId: 'c', name: 'Cookie', qty: 2, price: 50 }], deliveryFee: 50, customerId: 'k', payment: 'cash' });
  const t = saleTotals(sale);
  assert.equal(t.revenue, 150);
  assert.equal(t.goods, 100);
  assert.equal(t.delivery, 50);
  assert.equal(sale.bonusEarned, 10); // бонус лише з печива, не з доставки
  s.sales = [sale];
  s.expenses = [{ id: 'x', date: new Date().toISOString(), category: 'Транспорт', kind: 'Таксі', amount: 80 }];
  const rep = buildReport(s, periodRange('today'));
  assert.equal(rep.delivery, 50);
  assert.equal(rep.deliveries, 1);
  assert.equal(rep.transport, 80);
  assert.equal(rep.deliveryResult, -30);
  assert.equal(rep.products[0].revenue, 100); // виручка товару без доставки
  assert.equal(rep.net, 150 - sale.items[0].cost * 2 - 80);
});

test('напівфабрикат у грамах (солона карамель) усередині техкарти печива', async () => {
  const { computeCosts } = await import('../src/calc.js');
  const s = emptyState();
  s.ingredients = [
    { id: 'sugar', name: 'Цукор', category: 'Основа', baseUnit: 'g', packQty: 1000, packPrice: 40 },
    { id: 'cream', name: 'Вершки', category: 'Основа', baseUnit: 'ml', packQty: 500, packPrice: 100 },
    { id: 'flour', name: 'Борошно', category: 'Основа', baseUnit: 'g', packQty: 1000, packPrice: 30 },
  ];
  s.recipes = [
    { id: 'car', name: 'Карамель', yieldQty: 400, yieldUnit: 'g', wastePct: 0, items: [
      { id: 'a', type: 'ing', refId: 'sugar', qty: 200 }, // 8 ₴
      { id: 'b', type: 'ing', refId: 'cream', qty: 160 }, // 32 ₴ → 40 ₴ / 400 г = 0.1 ₴/г
    ], extras: [] },
    { id: 'ck', name: 'Cookie', yieldQty: 10, wastePct: 0, items: [
      { id: 'c', type: 'ing', refId: 'flour', qty: 500 }, // 15 ₴
      { id: 'd', type: 'rec', refId: 'car', qty: 100 }, // 100 г × 0.1 = 10 ₴
    ], extras: [] },
  ];
  const costs = computeCosts(s);
  assert.equal(Math.round(costs.get('car').perPiece * 1000) / 1000, 0.1);
  assert.equal(Math.round(costs.get('ck').batch * 100) / 100, 25);
  assert.equal(costs.get('ck').lines[1].unitLabel, 'г');
  assert.equal(costs.get('ck').doughG, 600); // 500 г борошна + 100 г карамелі
  // 10 печив → 100 г карамелі → 50 г цукру + 40 мл вершків
  const m = explode(s, 'ck', 10);
  assert.equal(Math.round(m.get('sugar')), 50);
  assert.equal(Math.round(m.get('cream')), 40);
  // план: 25 печив → 3 цілі заміси (30 шт) → карамелі треба 300 г → 1 заміс (400 г)
  const plan = bakePlan(s, new Map([['ck', 25]]), undefined, 1);
  const car = plan.rows.find((r) => r.recipe.id === 'car');
  assert.equal(Math.round(car.pieces), 300);
  assert.equal(car.batches, 1);
  const plan2 = bakePlan(s, new Map([['ck', 45]]), undefined, 1); // 5 замісів → 500 г карамелі → 2 заміси
  assert.equal(plan2.rows.find((r) => r.recipe.id === 'car').batches, 2);
  // зміна ціни цукру → перераховується і карамель, і печиво
  s.ingredients[0].packPrice = 80;
  assert.equal(Math.round(computeCosts(s).get('ck').batch * 100) / 100, 27); // карамель 48 ₴/400 г → 12 ₴ + борошно 15 ₴
});

test('скрипти: стартові додаються один раз, видалений не повертається, синхронізуються', async () => {
  const { SEED_SCRIPTS, CAFE_SCRIPTS, SEED_FOLDERS } = await import('../src/scriptSeeds.js');
  const total = SEED_SCRIPTS.length + CAFE_SCRIPTS.length;
  const s = normalize({});
  assert.equal(s.scripts.length, total);
  assert.equal(s.scriptFolders.length, SEED_FOLDERS.length);
  assert.equal(s.scriptFolders.find((f) => f.id === 'sf-cafes-guide').parentId, 'sf-cafes');
  assert.equal(normalize(s).scripts.length, total); // без дублів
  assert.equal(normalize({ settings: {}, sales: [] }).scripts.length, total);
  const a = stamp(s, produce(s, (d) => { d.scripts.splice(0, 1); d.scripts[0].text = 'мій текст'; }), 5000);
  const b = normalize(a);
  assert.equal(b.scripts.length, total - 1);
  assert.equal(b.scripts[0].text, 'мій текст');
  assert.ok(COLLECTIONS.includes('scripts'));
  // зберігання: ніде не лишилось «при кімнатній температурі» для Classic/Double
  for (const sc of [...SEED_SCRIPTS, ...CAFE_SCRIPTS]) assert.ok(!/кімнатній/.test(sc.text), sc.id);
});

test('скрипти: невідредагований старий текст оновлюється, відредагований — ні', () => {
  const oldText = `Вітаю! Як вам печиво? 🙂 Будемо дуже вдячні за кілька слів — для нас це важливо.

Невелика порада, як зберігати:
• печиво з кремом — у холодильнику, до 4 днів
• Classic і Double Chocolate — у закритій коробці при кімнатній температурі, до 7 днів (і їх можна підігріти 10 секунд у мікрохвильовці — будуть як щойно з печі)

І бонус: викладіть сторіз з нашим печивом і відмітьте @<нік> — отримаєте −15% на наступне замовлення 🍪`;
  const s1 = normalize({ scripts: [{ id: 'ss-client-9', folderId: 'sf-clients', title: '6', text: oldText }] });
  assert.match(s1.scripts.find((x) => x.id === 'ss-client-9').text, /у холодильнику, до 7 днів/);
  const s2 = normalize({ scripts: [{ id: 'ss-client-9', folderId: 'sf-clients', title: '6', text: oldText + ' (моє)' }] });
  assert.match(s2.scripts.find((x) => x.id === 'ss-client-9').text, /\(моє\)$/);
});

test('план випічки: половина розкладки замість подвійного запасу', () => {
  const s = base();
  s.recipes = [
    { id: 'dc', name: 'Double Chocolate', yieldQty: 49, wastePct: 0, items: [{ id: 'a', type: 'ing', refId: 'flour', qty: 1000 }], extras: [] },
    { id: 'car', name: 'Карамель', yieldQty: 1000, yieldUnit: 'g', wastePct: 0, items: [{ id: 'b', type: 'ing', refId: 'flour', qty: 1000 }], extras: [] },
  ];
  // 24 печива з розкладки на 49 → ½ розкладки (24,5 шт), а не 49
  const row = bakePlan(s, new Map([['dc', 24]])).rows.find((r) => r.recipe.id === 'dc');
  assert.equal(row.batches, 0.5);
  assert.equal(row.make, 24.5);
  // 400 г з техкарти на 1 кг → 0,5 розкладки = 500 г
  const car = bakePlan(s, new Map([['car', 400]])).rows.find((r) => r.recipe.id === 'car');
  assert.equal(car.batches, 0.5);
  assert.equal(car.make, 500);
  const flour = bakePlan(s, new Map([['car', 400]])).ingredients.find((x) => x.ing.id === 'flour');
  assert.equal(Math.round(flour.qty), 500);
  // 30 печив → 1 розкладка; ціла / точно — на вибір
  assert.equal(bakePlan(s, new Map([['dc', 30]])).rows[0].batches, 1);
  assert.equal(bakePlan(s, new Map([['dc', 24]]), undefined, 1).rows[0].batches, 1);
  assert.equal(bakePlan(s, new Map([['dc', 24]]), undefined, 0.25).rows[0].batches, 0.5);
  assert.equal(bakePlan(s, new Map([['car', 400]]), undefined, 0).rows[0].make, 400);
});

test('скрипти: платна пробна партія для кав\'ярні + без «начинок»', async () => {
  const { CAFE_SCRIPTS } = await import('../src/scriptSeeds.js');
  const s = normalize({});
  const paid = s.scripts.find((x) => x.id === 'ss-cafe-12');
  assert.ok(paid && paid.folderId === 'sf-cafes' && paid.order > 1 && paid.order < 2);
  assert.match(paid.text, /KUS Box/);
  assert.ok(!/безкоштовн/i.test(paid.text));
  // старий (нередагований) текст першого повідомлення оновлюється
  const oldText = `Вітаю! 🙂 Мене звати <ім'я>, я з KUS — ми печемо американське печиво з начинками тут, у Вінниці.
<Персональний комплімент: атмосфера / кава / подача — що реально сподобалось у вашому закладі>. Думаю, наше печиво гарно доповнить вашу каву.
Хочемо безкоштовно передати вам на дегустацію KUS Box — усі 6 смаків. Підкажіть, будь ласка, з ким можна про це поговорити і коли зручно завезти?`;
  const s2 = normalize({ scripts: [{ ...CAFE_SCRIPTS.find((x) => x.id === 'ss-cafe-1'), text: oldText }] });
  assert.ok(!/начинк/.test(s2.scripts.find((x) => x.id === 'ss-cafe-1').text));
  // відредагований користувачем — не чіпаємо
  const s3 = normalize({ scripts: [{ ...CAFE_SCRIPTS.find((x) => x.id === 'ss-cafe-1'), text: 'мій текст' }] });
  assert.equal(s3.scripts.find((x) => x.id === 'ss-cafe-1').text, 'мій текст');
});
