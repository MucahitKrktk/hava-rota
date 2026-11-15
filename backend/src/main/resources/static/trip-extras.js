const savedKey = 'rotahava.saved.v1';
const remindersKey = 'rotahava.reminders.v1';
const remindersPath = '/api/v1/trip-reminders';
const displayDate = new Intl.DateTimeFormat('tr-TR', {
  timeZone: 'Europe/Istanbul', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const localClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit',
});

function readList(key) {
  try {
    const items = JSON.parse(localStorage.getItem(key));
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function writeList(key, items) {
  localStorage.setItem(key, JSON.stringify(items));
}

function normalizeTrip(item) {
  const place = name => typeof name === 'string' && name.trim() && name.length <= 160;
  if (!place(item?.origin) || !place(item.destination)
      || typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)
      || !Number.isFinite(Date.parse(item.date)) || new Date(item.date).toISOString().slice(0, 10) !== item.date
      || typeof item.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.time)
      || !Array.isArray(item.stops) || item.stops.length > 10
      || item.stops.some(stop => !place(stop?.location) || !Number.isInteger(stop.minutes) || stop.minutes < 0 || stop.minutes > 1440)
      || (item.routeId != null && (typeof item.routeId !== 'string' || !/^[0-9a-f]{64}$/.test(item.routeId)))) {
    return null;
  }
  return {origin: item.origin.trim(), destination: item.destination.trim(), date: item.date, time: item.time,
    stops: item.stops.map(({location, minutes}) => ({location: location.trim(), minutes})),
    ...(item.routeId ? {routeId: item.routeId} : {})};
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, click, className = 'rh-button rh-tinted rh-secondary') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', click);
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'rh-icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', './icons.svg?v=gece16#' + name);
  svg.append(use);
  return svg;
}

function removeButton(label, click) {
  const node = element('button', '', 'rh-icon-button rh-remove');
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.append(icon('xmark'));
  node.addEventListener('click', click);
  return node;
}

function rowButton(title, detail, click) {
  const node = element('button', '', 'rh-row-button');
  node.type = 'button';
  node.append(element('span', title), element('small', detail));
  node.addEventListener('click', click);
  return node;
}

async function api(path, body, controller = new AbortController()) {
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? {'Content-Type': 'application/json', Accept: 'application/json'} : {Accept: 'application/json'},
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    if (response.status === 404 && !body) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.detail ?? 'İşlem tamamlanamadı. Tekrar dene.');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function routeName(trip) {
  return trip.origin + ' → ' + trip.destination;
}

export function setupTripExtras({byId, time, turkeyDate, condition, band, snapshot, loadTrip, useTime}) {
  const comparison = byId('comparison');
  let comparisonRequest;
  let reminderCheckInProgress = false;
  let reminderSignature;

  function toggle(control, panel, open) {
    panel.hidden = !open;
    control.setAttribute('aria-expanded', String(open));
  }

  function message(text) {
    byId('tool-status').textContent = text;
  }

  function reset() {
    comparisonRequest?.abort();
    comparisonRequest = null;
    toggle(byId('compare'), comparison, false);
    toggle(byId('remind'), byId('remind-form'), false);
    byId('share-fallback').hidden = true;
    message('');
  }

  function compareCards(options) {
    const [base] = options;
    const earliest = Math.min(...options.map(option => Date.parse(option.departureAt)));
    const latest = Math.max(...options.map(option => Date.parse(option.arrivalAt)));
    return options.map((option, index) => {
      const card = element('article', '', 'rh-compare-card');
      card.dataset.current = String(index === 0);
      const available = option.provinces.filter(visit => condition(visit.highlight.forecast).priority >= 0);
      const head = element('div', '', 'rh-compare-head');
      const title = element('div', '');
      title.append(element('h3', time(option.departureAt)), element('p', 'varış ' + time(option.arrivalAt)));
      head.append(title, index === 0 ? element('span', 'Seçilen', 'rh-tag') : button('Bu saati kullan', () => {
        const at = new Date(option.departureAt);
        useTime(turkeyDate(at), localClock.format(at));
      }));
      // Every bar shares one clock axis, so the same hour lines up across the cards.
      const departure = Date.parse(option.departureAt);
      const arrival = Date.parse(option.arrivalAt);
      const track = element('div', '', 'rh-compare-track');
      const bar = element('div', '', 'rh-compare-bar');
      bar.style.left = (departure - earliest) / (latest - earliest) * 100 + '%';
      bar.style.width = (arrival - departure) / (latest - earliest) * 100 + '%';
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', 'İl il hava: ' + option.provinces.map(visit =>
        visit.province.name + ' ' + condition(visit.highlight.forecast).label).join(', '));
      bar.append(...option.provinces.map((visit, position) => {
        const piece = element('span', '');
        const until = position + 1 < option.provinces.length ? Date.parse(option.provinces[position + 1].from) : arrival;
        piece.style.flex = Math.max(0, until - Date.parse(visit.from)) / 60000 + ' 1 0';
        const stretch = band(visit.highlight.forecast);
        if (stretch.key !== 'none') piece.style.background = stretch.color;
        piece.title = visit.province.name + ' · ' + condition(visit.highlight.forecast).label;
        return piece;
      }));
      track.append(bar);
      const notes = new Map();
      option.provinces.forEach((visit, position) => {
        const weather = condition(visit.highlight.forecast);
        const original = condition(base.provinces[position]?.highlight.forecast);
        if (weather.priority < 0 || visit.province.code === 'OUTSIDE') return;
        const color = band(visit.highlight.forecast).color;
        if (index === 0 && weather.priority >= 2) {
          notes.set(visit.province.name + ' · ' + weather.label + ' · ' + time(visit.highlight.at), color);
        }
        if (index > 0 && weather !== original && (weather.priority >= 2 || original.priority >= 2)) {
          notes.set(visit.province.name + ' · ' + original.label + ' → ' + weather.label + ' · ' + time(visit.highlight.at), color);
        }
      });
      card.append(head, track);
      if (notes.size) {
        const list = element('ul', '');
        list.append(...[...notes].map(([note, color]) => {
          const item = element('li', note);
          item.style.setProperty('--dot', color);
          return item;
        }));
        card.append(list);
      }
      if (!available.length) card.append(element('p', 'Bu saat için rota tahmini yok.'));
      else if (available.length < option.provinces.length) card.append(element('p', 'Rotanın bir kısmı için tahmin yok.'));
      else if (!notes.size) card.append(element('p', index ? 'Öne çıkan hava koşulu aynı.' : 'Yağış veya sis öne çıkmıyor.'));
      return {card, departure};
    }).sort((a, b) => a.departure - b.departure).map(({card}) => card);
  }

  byId('compare').addEventListener('click', async () => {
    const open = comparison.hidden;
    message('');
    byId('share-fallback').hidden = true;
    toggle(byId('compare'), comparison, open);
    comparisonRequest?.abort();
    if (!open) return;
    const current = snapshot();
    if (!current) return;
    const original = Date.parse(current.input.departureAt);
    const hour = 3600000;
    const earlier = original - 2 * hour;
    const now = Date.now();
    byId('compare-options').replaceChildren();
    if (original <= now) {
      byId('compare-status').textContent = 'Çıkış saati geçti. Rotayı düzenleyip yeni bir çıkış saati seç.';
      return;
    }
    const alternatives = [earlier <= now ? original + hour : earlier, original + 2 * hour]
      .map(at => new Date(at).toISOString());
    const controller = new AbortController();
    comparisonRequest = controller;
    byId('compare-status').textContent = 'Geçiş saatleri karşılaştırılıyor…';
    try {
      const options = await api('/api/v1/trip-plans/compare', {trip: current.input, alternatives}, controller);
      if (comparisonRequest !== controller) return;
      byId('compare-options').replaceChildren(...compareCards(options));
      byId('compare-status').textContent = '';
    } catch (error) {
      if (comparisonRequest === controller && !comparison.hidden) {
        byId('compare-status').textContent = error.message || 'Saatler karşılaştırılamadı. Paneli kapatıp yeniden dene.';
      }
    }
  });

  function savedRoutes() {
    return readList(savedKey).map(normalizeTrip).filter(Boolean);
  }

  function renderSaved() {
    const saved = savedRoutes();
    byId('saved').hidden = saved.length === 0;
    byId('saved-list').replaceChildren(...saved.map(item => {
      const row = element('li', '');
      const when = displayDate.format(new Date(item.date + 'T' + item.time + ':00+03:00'));
      const stops = item.stops.length ? ' · ' + item.stops.length + ' ara nokta' : '';
      row.append(rowButton(routeName(item), when + stops, () => {
          loadTrip(item);
          byId('origin').focus();
        }),
        removeButton(routeName(item) + ' kaydını kaldır', () => {
          try {
            writeList(savedKey, savedRoutes().filter(route => JSON.stringify(route) !== JSON.stringify(item)));
            renderSaved();
          } catch {
            byId('entry-status').textContent = 'Tarayıcı kaydedilen rotayı kaldıramadı.';
          }
        }));
      return row;
    }));
  }

  byId('save').addEventListener('click', () => {
    byId('share-fallback').hidden = true;
    const current = normalizeTrip(snapshot());
    if (!current) return;
    const saved = savedRoutes();
    if (saved.some(item => JSON.stringify(item) === JSON.stringify(current))) {
      message('Bu rota zaten kayıtlı.');
      return;
    }
    if (saved.length >= 20) {
      message('20 kayıtlı rota sınırına ulaştın. Yeni rota için bir kaydı kaldır.');
      return;
    }
    try {
      writeList(savedKey, [current, ...saved]);
      renderSaved();
      message('Rota bu tarayıcıya kaydedildi.');
    } catch {
      message('Tarayıcı rotayı kaydedemedi.');
    }
  });

  byId('share').addEventListener('click', async () => {
    const current = normalizeTrip(snapshot());
    if (!current) return;
    const url = new URL(location.pathname, location.origin);
    url.hash = 'rota=' + encodeURIComponent(JSON.stringify(current));
    byId('share-fallback').hidden = true;
    message('');
    // On a phone the system share sheet is what "Paylaş" means; elsewhere the link goes to the clipboard.
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({title: 'RotaHava · ' + routeName(current), url: url.href});
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      message('Rota bağlantısı kopyalandı.');
      return;
    } catch {
      // Some browsers and embedded views refuse the clipboard API; the selection-based copy often still works.
    }
    byId('share-fallback').hidden = false;
    byId('share-link').value = url.href;
    byId('share-link').focus();
    byId('share-link').select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    if (copied) {
      byId('share-fallback').hidden = true;
      message('Rota bağlantısı kopyalandı.');
    } else {
      message('Bağlantı kopyalanamadı. Aşağıdan seçip kopyalayabilirsin.');
    }
  });

  function loadSharedTrip() {
    if (!location.hash.startsWith('#rota=')) return;
    let shared;
    try {
      if (location.hash.length < 35000) {
        shared = normalizeTrip(JSON.parse(decodeURIComponent(location.hash.slice(6))));
      }
    } catch {
      // A malformed share leaves the entry form available.
    }
    if (shared) loadTrip(shared, 'Paylaşılan rota forma yüklendi.');
    else byId('entry-status').textContent = 'Bu rota bağlantısı açılamadı.';
  }

  function localReminders() {
    return readList(remindersKey).filter(item => typeof item?.name === 'string'
      && typeof item?.id === 'string' && /^[\da-f-]{36}$/i.test(item.id));
  }

  function reminderLabel(view) {
    if (view.state === 'PENDING') return displayDate.format(new Date(view.nextCheckAt)) + ' · Kontrol bekleniyor';
    if (view.state === 'UNAVAILABLE') return 'Güncel tahmin alınamadı.';
    if (view.state === 'UNCHANGED') return 'Öne çıkan hava koşullarında değişiklik yok.';
    return view.changes.map(change => change.province + ' · '
      + condition({condition: change.before}).label + ' → ' + condition({condition: change.after}).label).join(' | ');
  }

  async function notify(item, label) {
    if (globalThis.Notification?.permission !== 'granted' || !navigator.serviceWorker) return;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration?.active) {
        await registration.showNotification(item.name, {body: label, tag: 'rotahava-' + item.id});
      }
    } catch {
      // The forecast result is also shown in the reminder list.
    }
  }

  async function cancelReminder(item) {
    try {
      const response = await fetch(remindersPath + '/' + item.id, {method: 'DELETE', signal: AbortSignal.timeout(8000)});
      if (!response.ok && response.status !== 404) throw new Error();
      writeList(remindersKey, localReminders().filter(reminder => reminder.id !== item.id));
      await refreshReminders();
    } catch {
      byId('reminder-summary').textContent = 'Hatırlatma kaldırılamadı. Tekrar dene.';
    }
  }

  async function refreshReminders() {
    if (reminderCheckInProgress) return;
    reminderCheckInProgress = true;
    try {
      const items = localReminders();
      const views = await Promise.all(items.map(async item => {
        if (item.view && item.view.state !== 'PENDING') return item;
        try {
          const view = await api(remindersPath + '/' + item.id);
          return {...item, view};
        } catch {
          return item;
        }
      }));
      const latest = new Map(views.map(item => [item.id, item]));
      const current = localReminders().flatMap(item => {
        const fetched = latest.get(item.id);
        if (fetched?.view === null) return [];
        return [{...item, view: fetched?.view ?? item.view}];
      });
      for (const item of current) {
        if (item.view?.state === 'CHANGED' && !item.notified) {
          item.notified = true;
          byId('reminders').open = true;
          void notify(item, reminderLabel(item.view));
        }
      }
      const signature = JSON.stringify(current);
      if (signature !== JSON.stringify(items)) writeList(remindersKey, current);
      if (signature === reminderSignature) return;
      reminderSignature = signature;
      byId('reminders').hidden = current.length === 0;
      const changed = current.filter(item => item.view?.state === 'CHANGED').length;
      byId('reminder-summary').textContent = 'Yolculuk hatırlatmaları' + (changed ? ' · ' + changed + ' hava değişikliği' : '');
      byId('reminder-list').replaceChildren(...current.map(item => {
        const row = element('li', '');
        const label = element('span', '', 'rh-row-button rh-row-static');
        label.append(element('span', item.name), element('small', item.view ? reminderLabel(item.view) : 'Kontrol bekleniyor'));
        row.append(label, removeButton(item.name + ' hatırlatmasını kaldır', () => cancelReminder(item)));
        return row;
      }));
    } catch {
      byId('reminder-summary').textContent = 'Hatırlatma durumu yüklenemedi.';
    } finally {
      reminderCheckInProgress = false;
    }
  }

  byId('remind').addEventListener('click', () => {
    message('');
    byId('share-fallback').hidden = true;
    toggle(byId('remind'), byId('remind-form'), byId('remind-form').hidden);
  });

  byId('remind-form').addEventListener('submit', async event => {
    event.preventDefault();
    const current = snapshot();
    if (!current) return;
    const departure = Date.parse(current.input.departureAt);
    if (departure <= Date.now() || departure > Date.now() + 30 * 86400000) {
      message('Hatırlatma için önümüzdeki 30 gün içinde bir çıkış saati seç.');
      return;
    }
    if (localReminders().length >= 10) {
      message('10 hatırlatma sınırına ulaştın. Yeni hatırlatma için birini kaldır.');
      return;
    }
    const submit = event.submitter;
    submit.disabled = true;
    const baseline = {};
    for (const visit of current.visits) {
      const code = visit.province.code;
      const forecast = visit.highlight.forecast;
      if (code !== 'OUTSIDE' && (!baseline[code] || condition(forecast).priority > condition({condition: baseline[code]}).priority)) {
        baseline[code] = forecast.condition;
      }
    }
    const leadMinutes = Number(byId('lead').value);
    try {
      writeList(remindersKey, localReminders());
      if (globalThis.Notification?.permission === 'default' && navigator.serviceWorker) {
        void Notification.requestPermission().catch(() => {});
      }
      if (navigator.serviceWorker) void navigator.serviceWorker.register('./reminder-worker.js').catch(() => {});
      const view = await api(remindersPath, {trip: current.input, leadMinutes, baseline});
      try {
        writeList(remindersKey, [{id: view.id, name: routeName(current), view}, ...localReminders()]);
      } catch (error) {
        void fetch(remindersPath + '/' + view.id, {method: 'DELETE'}).catch(() => {});
        throw error;
      }
      toggle(byId('remind'), byId('remind-form'), false);
      message('Hatırlatma kuruldu.');
      void refreshReminders();
    } catch (error) {
      message(error.message || 'Hatırlatma kurulamadı. Tekrar dene.');
    } finally {
      submit.disabled = false;
    }
  });

  window.addEventListener('storage', event => {
    if (event.key === savedKey) renderSaved();
    if (event.key === remindersKey) void refreshReminders();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshReminders();
  });
  window.addEventListener('hashchange', loadSharedTrip);
  setInterval(refreshReminders, 30000);
  loadSharedTrip();
  renderSaved();
  void refreshReminders();
  return {reset};
}
