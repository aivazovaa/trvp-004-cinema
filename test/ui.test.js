// Сквозной сценарий в настоящем браузере. Каждый шаг выполняется через интерфейс,
// итог сверяется со строками в файле SQLite. Нужен установленный Google Chrome.
import assert from 'node:assert/strict';
import { after, before, beforeEach, afterEach, describe, test } from 'node:test';
import { chromium } from 'playwright-core';
import { startServer } from './helpers.js';

const FILM = 'Проходя МиМАПР';
const PERSON = 'Бурков Павел Викторович';

let browser;
let api;
let page;
let problems;

before(async () => { browser = await chromium.launch({ channel: 'chrome' }); });
after(async () => { await browser.close(); });
beforeEach(async () => {
  api = await startServer({ seed: true });
  page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', timezoneId: 'Asia/Vladivostok' });
  page.setDefaultTimeout(15000);
  problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(api.url);
  await row('18:00').click();
  await person('Волкова').waitFor();
});
afterEach(async () => {
  await page.close();
  await api.stop();
  assert.deepEqual(problems, [], 'ошибки JavaScript на странице');
});

const row = (time) => page.locator('.session', { has: page.locator('.s-time', { hasText: new RegExp(`^${time}`) }) });
const person = (name) => page.locator('.people-list .people', { hasText: name });
const button = (name) => page.getByRole('button', { name, exact: true });
const dialog = () => page.getByRole('dialog');
const free = async (time) => Number.parseInt(await row(time).locator('.seats').innerText(), 10);
const bookingRows = (name = PERSON) => api.snapshot().bookings.filter((b) => b.full_name === name);
const sessionRow = (time) => api.snapshot().sessions.find((s) => s.starts_at.includes(`T${time}`));

async function book(name, tickets) {
  await page.getByLabel('ФИО').fill(name);
  await page.getByLabel('Билеты').fill(String(tickets));
  await button('Забронировать').click();
}

async function createSession(time, { film = FILM, hall } = {}) {
  await page.locator('#new-session').click();
  await dialog().getByLabel('Фильм').fill(film);
  await dialog().getByLabel('Начало').fill(time);
  if (hall) await dialog().getByLabel('Зал').selectOption(hall);
  await button('Создать сеанс').click();
}

/** Выполняет отказ и проверяет, что в базе ничего не изменилось */
async function refused(action, text) {
  const saved = api.snapshot();
  await action();
  await page.getByRole('alert').filter({ hasText: text }).waitFor();
  assert.deepEqual(api.snapshot(), saved);
}

describe('касса в браузере', () => {
  test('сценарий смены: сеанс, бронь, лимит, перенос, удаление', async () => {
    const initial = api.snapshot();
    assert.equal(await free('18:00'), 111);
    assert.equal(await free('21:15'), 2);

    await refused(() => createSession('20:10'), 'Зал 1 занят: «Проходя МиМАПР», 18:00–20:00');
    assert.equal(await dialog().getByLabel('Начало').inputValue(), '20:10', 'введённое время осталось в форме');
    assert.equal(await dialog().getByLabel('Фильм').inputValue(), FILM);
    await dialog().getByLabel('Начало').fill('20:15');
    await button('Создать сеанс').click();
    await row('20:15').waitFor();
    const { id } = sessionRow('20:15');

    await button('Изменить сеанс').click();
    assert.equal(await dialog().locator('output').innerText(), id);
    await dialog().getByLabel('Начало').fill('20:30');
    await button('Сохранить').click();
    await row('20:30').waitFor();
    assert.equal(sessionRow('20:30').id, id);
    assert.equal(sessionRow('20:30').duration_minutes, 120);

    await book(PERSON, 2);
    await person(PERSON).waitFor();
    const [{ id: bookingId }] = bookingRows();
    await page.getByLabel('ФИО').pressSequentially('бур');
    await page.getByRole('option', { name: PERSON }).click();
    await page.getByText('Уже 2 билета на этот сеанс').waitFor();
    await button('Забронировать').click();
    await person(PERSON).locator('.number', { hasText: '3' }).waitFor();
    assert.deepEqual(bookingRows().map((b) => [b.id, b.tickets]), [[bookingId, 3]]);
    await refused(() => book(PERSON, 6), 'Уже забронировано 3 билета. Можно добавить ещё 5.');

    await button(`Изменить бронь: ${PERSON}`).click();
    await button('Больше билетов').last().click();
    await button('Сохранить').click();
    await person(PERSON).locator('.number', { hasText: '4' }).waitFor();
    await page.getByText('Уже 4 билета на этот сеанс').waitFor();
    assert.equal(await page.getByRole('alert').count(), 0, 'устаревший отказ исчез');

    await button(`Перенести на другой сеанс: ${PERSON}`).click();
    const options = dialog().locator('.option');
    assert.deepEqual(await options.locator('.option-time').allInnerTexts(), ['18:00', '21:15']);
    await options.filter({ hasText: '21:15' }).click();
    await dialog().getByText('На сеанс в 21:15 осталось 2 места. Для переноса нужно 4.').waitFor();
    await refused(() => button('Перенести').click(), 'Перенос отклонён. На сеанс в 21:15 осталось 2 места. Для переноса нужно 4.');
    await options.filter({ hasText: '18:00' }).click();
    await button('Перенести').click();
    await page.waitForFunction(() => document.querySelector('.people-list').innerText.includes('Броней пока нет'));
    assert.equal(await free('20:30'), 120);
    assert.equal(await free('18:00'), 107);
    assert.deepEqual(bookingRows().map((b) => [b.id, b.tickets, b.session_id]), [[bookingId, 4, sessionRow('18:00').id]]);

    await row('18:00').click();
    await button(`Удалить бронь: ${PERSON}`).click();
    await dialog().getByRole('button', { name: 'Удалить бронь' }).click();
    await person(PERSON).waitFor({ state: 'detached' });
    await row('20:30').click();
    await button('Удалить сеанс').click();
    await dialog().getByRole('button', { name: 'Удалить сеанс' }).click();
    await row('20:30').waitFor({ state: 'detached' });
    await page.reload();
    await row('18:00').waitFor();
    assert.equal(await free('18:00'), 111);
    assert.equal(await page.locator('.session').count(), 6);
    assert.deepEqual(api.snapshot(), initial, 'после уборки база вернулась к начальной');
  });

  test('неверный ввод не уходит в базу', async () => {
    await refused(() => button('Забронировать').click(), 'Укажите ФИО');
    for (const value of ['0', '-1', '1,5', 'два', '']) {
      await refused(() => book('Иванов Иван', value), 'целым числом от 1');
    }
    await refused(() => book('Иванов Иван', 9), 'не больше 8 билетов');
    await row('21:15').click();
    await person('Агеев').waitFor();
    await refused(() => book(PERSON, 3), 'осталось 2 места');
    await page.getByLabel('Билеты').fill('2');
    await button('Забронировать').click();
    await person(PERSON).waitFor();
    assert.equal(await free('21:15'), 0);
  });

  test('объединение при смене ФИО и отмена удаления сеанса', async () => {
    await book('Ким Артем', 2);
    await button('Изменить бронь: Ким Артем').click();
    await dialog().getByLabel('ФИО').fill('Ким Артём Сергеевич');
    const saved = api.snapshot();
    await button('Сохранить').click();
    await dialog().getByText('брони объединятся и станет 6 билетов').waitFor();
    assert.deepEqual(api.snapshot(), saved);
    await button('Объединить').click();
    await person('Ким Артем').waitFor({ state: 'detached' });
    assert.equal(bookingRows('Ким Артём Сергеевич')[0].tickets, 6);

    await button('Удалить сеанс').click();
    await dialog().getByText('Вместе с сеансом удалятся 3 брони на 11 билетов').waitFor();
    const trash = await button('Удалить сеанс').first().elementHandle();
    const reread = page.waitForResponse((r) => r.url().endsWith('/bookings'));
    await button('Отмена').click();
    await reread;
    assert.equal(await trash.evaluate((element) => element.isConnected), true, 'без изменений кнопки не пересоздаются');
    assert.equal(api.snapshot().sessions.length, 6);
    await button('Удалить сеанс').click();
    await button('Удалить сеанс и 3 брони').click();
    await row('18:00').waitFor({ state: 'detached' });
    assert.equal(api.snapshot().sessions.length, 5);
    assert.deepEqual(api.integrity(), { foreignKeys: [], check: 'ok' });
  });

  test('быстрый переход между полями не возвращает фокус назад', async () => {
    await button('Изменить бронь: Ким Артём Сергеевич').click();
    await dialog().waitFor();
    const focused = await page.evaluate(async () => {
      const [name, count] = document.querySelectorAll('dialog input');
      const frame = () => new Promise((resolve) => { requestAnimationFrame(resolve); });
      name.focus();
      count.focus();
      name.focus();
      await frame();
      await frame();
      return document.activeElement === name;
    });
    assert.equal(focused, true);
  });

  test('даты, календарь, фильтр залов, новый фильм без кадра', async () => {
    await page.getByRole('button', { name: /^Завтра/ }).click();
    await page.getByText('сеансов нет').waitFor();
    await createSession('0015', { film: 'Очень длинное название фильма про курсовую, которую сдавали восемь семестров подряд', hall: 'hall-2' });
    await row('00:15').waitFor();
    assert.equal(await page.locator('.session .still-type').count(), 1);
    await book('Константинопольская-Преображенская Александра-Виктория Максимилиановна', 8);
    await person('Константинопольская').waitFor();
    await book('Иванов Иван', 9);
    await page.getByRole('alert').waitFor();
    const [created] = api.snapshot().sessions.filter((s) => s.hall_id === 'hall-2' && s.starts_at.includes('T00:15'));
    assert.match(created.starts_at, /T00:15:00\+03:00$/, 'время кинотеатра не зависит от пояса браузера');
    await page.getByLabel('Зал', { exact: true }).selectOption('hall-1');
    await page.getByText('в зале 1 сеансов нет').waitFor();
    await page.getByLabel('Зал', { exact: true }).selectOption('');
    await page.locator('.picker').evaluate((input) => { input.value = '2027-02-14'; input.dispatchEvent(new Event('change')); });
    await page.getByRole('button', { name: 'Вс, 14 фев' }).waitFor();
    await page.getByText('14 февраля сеансов нет').waitFor();
    await page.getByRole('button', { name: /^Сегодня/ }).click();
    await row('15:30').waitFor();
  });

  test('ошибка загрузки и повтор, работа с клавиатуры', async () => {
    await page.route('**/api/sessions?*', (route) => route.abort());
    await page.getByRole('button', { name: /^Завтра/ }).click();
    await page.getByRole('alert').filter({ hasText: 'Не удалось загрузить сеансы' }).waitFor();
    await page.unroute('**/api/sessions?*');
    await button('Повторить').click();
    await page.getByText('сеансов нет').waitFor();
    await page.getByRole('button', { name: /^Сегодня/ }).click();
    await row('16:10').focus();
    await page.keyboard.press('Enter');
    await person('Быков').waitFor();
    await button('Изменить бронь: Быков Тимур Ренатович').focus();
    await page.keyboard.press('Enter');
    await dialog().waitFor();
    await page.keyboard.press('Escape');
    await dialog().waitFor({ state: 'detached' });
  });
});
