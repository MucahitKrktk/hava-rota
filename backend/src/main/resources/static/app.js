import countries from './map-data.js';
import provinceMap from './province-map-data.js';
import provinceLabels from './province-label-data.js?v=il-adlari';
import {setupMapTiles} from './map-tiles.js';
import {weatherText, weatherSignals, signalStrength} from './route-weather.js?v=gece';
import {setupPlaceSuggestions} from './place-suggestions.js';
import {setupWaypointEditor} from './waypoint-editor.js?v=gece16';
import {setupTripExtras} from './trip-extras.js?v=gece16';

const byId = id => document.getElementById('rh-' + id);
const geo = byId('geo');
const labelMeasure = document.createElement('canvas').getContext('2d');
const mapTiles = setupMapTiles(byId('map-tiles'), byId('tile-status'));
const entry = byId('entry');
const results = byId('results');
const departureDate = byId('date');
const departureTime = byId('departure');
const traveler = byId('traveler');
const weatherDetail = byId('detail');
const panel = byId('panel');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const turkeyBounds = [[25.4, 35.6], [45.0, 42.4]];
const turkeyTime = 'Europe/Istanbul';
const timeFormatter = new Intl.DateTimeFormat('tr-TR', {
  timeZone: turkeyTime, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: turkeyTime, year: 'numeric', month: '2-digit', day: '2-digit',
});
const numberFormatter = new Intl.NumberFormat('tr-TR', {maximumFractionDigits: 1});
const pastDepartureMessage = 'Çıkış saati geçti. İleri bir tarih ve saat seç.';
const shortCrossingMaxMeters = 5000;
const conditions = {
  CLEAR: {priority: 0, kind: 'clear', label: 'Açık', icon: 'sun'},
  CLOUDY: {priority: 1, kind: 'cloud', label: 'Bulutlu', icon: 'cloud'},
  RAIN: {priority: 3, kind: 'rain', label: 'Yağmur', icon: 'rain'},
  FOG: {priority: 2, kind: 'cloud', label: 'Sis', icon: 'fog'},
  FREEZING_RAIN: {priority: 5, kind: 'rain', label: 'Donan yağış', icon: 'freezing'},
  THUNDERSTORM: {priority: 6, kind: 'rain', label: 'Gök gürültülü sağanak', icon: 'storm'},
  SNOW: {priority: 4, kind: 'snow', label: 'Kar yağışı', icon: 'snow'},
  UNAVAILABLE: {priority: -1, kind: 'unavailable', label: 'Tahmin yok'},
};

const bandKinds = {
  CLEAR: {key: 'CLEAR', color: '#f2c14e', tint: '#f2c14e', label: 'Açık'},
  CLOUDY: {key: 'CLOUDY', color: '#3a424b', tint: '#a7afb7', label: 'Bulutlu'},
  UNAVAILABLE: {key: 'none', color: 'transparent', tint: '#808a94', label: 'Tahmin yok'},
};
const stopKind = {key: 'stop', color: 'transparent', label: 'Mola'};
const ribbonSlots = [byId('ribbon-panel'), byId('ribbon-dock')];
const wideLayout = matchMedia('(min-width: 761px)');

let ribbon = null;
let trip = null;
let plan = null;
let visits = [];
let provinceGroups = new Map();
let routeVisits = [];
let points = [];
let shape = [];
let shapeDistances = [];
let cityButtons = [];
let stops = [];
let selected = null;
let pending = null;
let frame = 0;
let travelerPosition = null;
let showCompactDetail = false;
let detailClosed = false;
let optionRequest = null;
let resetRouteOnRetry = false;
let followCurrentDeparture = true;
const hiddenCities = new Set();
const mapVectorScale = 1_000_000;
let mapView = null;
let mapCenter = null;
let mapZoom = 1;
let mapDrag = null;
let mapFrame = 0;
let roadLayer = false;
let routeWeather = [];
let weatherEvents = [];

function turkeyDate(date) {
  const parts = Object.fromEntries(dayFormatter.formatToParts(date).map(({type, value}) => [type, value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function departureAt(date, time) {
  return date + 'T' + time + ':00+03:00';
}

function departureHasPassed(date, time) {
  return Date.parse(departureAt(date, time)) <= Date.now();
}

function updateDepartureFields() {
  const minute = 60_000;
  const nextMinute = new Date((Math.floor(Date.now() / minute) + 1) * minute);
  const date = turkeyDate(nextMinute);
  const time = timeFormatter.format(nextMinute);
  departureDate.min = date;
  if (followCurrentDeparture) {
    // Leave headroom: a departure of "this minute" expires while the plan is still on screen.
    const soon = new Date(Math.ceil((Date.now() + 10 * minute) / (5 * minute)) * 5 * minute);
    departureDate.value = turkeyDate(soon);
    departureTime.value = timeFormatter.format(soon);
  }
  departureTime.min = departureDate.value === date ? time : '';
}

function time(value) {
  const date = new Date(value);
  const clock = timeFormatter.format(date);
  return turkeyDate(date) === trip?.date
    ? clock
    : clock + ' · ' + date.toLocaleDateString('tr-TR', {timeZone: turkeyTime, day: 'numeric', month: 'short'})
      .replace(' ', ' ');
}

function condition(forecast) {
  return conditions[forecast?.condition] ?? conditions.UNAVAILABLE;
}

function temperature(forecast) {
  return Number.isFinite(forecast?.temperatureC) ? numberFormatter.format(forecast.temperatureC) + '°' : '—';
}

// The colour a stretch of road takes in the ribbon, the list rail and the comparison bars.
function band(forecast) {
  const signal = weatherSignals(forecast)[0];
  if (signal) return {key: signal.key, color: signal.color, tint: signal.color, label: signal.key === 'FOG' ? 'Sis' : signal.label};
  return bandKinds[forecast?.condition] ?? bandKinds.UNAVAILABLE;
}

function tint(forecast) {
  const own = weatherSignals(forecast).find(signal => signal.key === forecast?.condition);
  return own?.color ?? (bandKinds[forecast?.condition] ?? bandKinds.UNAVAILABLE).tint;
}

// A clear sky after dark is a moon, not a sun. Sunrise and sunset come from the date and the longitude
// (NOAA-style approximation at Turkey's mean latitude), so a summer evening stays light until late.
function weatherIcon(forecast, at, longitude = 35) {
  const symbol = condition(forecast).icon;
  if (symbol !== 'sun' || !at) return symbol;
  const date = new Date(at);
  const day = (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86_400_000;
  const radians = Math.PI / 180;
  const declination = 23.44 * radians * Math.sin(2 * Math.PI * (284 + day) / 365);
  const yearAngle = 2 * Math.PI * (day - 81) / 364;
  const equationOfTime = 9.87 * Math.sin(2 * yearAngle) - 7.53 * Math.cos(yearAngle) - 1.5 * Math.sin(yearAngle);
  const latitude = 39 * radians;
  const cosine = (Math.sin(-.833 * radians) - Math.sin(latitude) * Math.sin(declination))
    / (Math.cos(latitude) * Math.cos(declination));
  const halfDay = Math.acos(Math.max(-1, Math.min(1, cosine))) / radians / 15;
  const solarNoon = 12 - longitude / 15 - equationOfTime / 60;
  const hour = date.getUTCHours() + date.getUTCMinutes() / 60;
  return Math.abs(hour - solarNoon) > halfDay ? 'moon' : symbol;
}

function visitLongitude(visit) {
  return plan?.route[visit?.firstPoint]?.coordinate.longitude;
}

function plateCode(province) {
  return /^TR-(\d{2})$/.exec(province.code)?.[1] ?? '';
}

function clock(value) {
  return timeFormatter.format(new Date(value));
}

function status(message, error = false, retry = false) {
  if (!entry.hidden) {
    const element = byId('entry-status');
    element.textContent = message;
    element.dataset.error = String(error);
    if (error && message) element.scrollIntoView({block: 'nearest'});
    return;
  }
  const element = byId('status');
  element.textContent = message;
  element.parentElement.dataset.error = String(error);
  byId('retry').hidden = !retry;
}

function setBusy(busy) {
  byId('fields').disabled = busy && !entry.hidden;
  byId('form').setAttribute('aria-busy', String(busy && !entry.hidden));
  byId('submit-label').textContent = busy && !entry.hidden ? 'Hesaplanıyor…' : 'Rotayı hesapla';
  byId('overview').setAttribute('aria-busy', String(busy));
  byId('cities').setAttribute('aria-busy', String(busy));
  byId('play').disabled = busy || !plan;
  byId('add').disabled = busy || !plan || stops.length >= 10;
  byId('route-choices').disabled = busy || !plan;
  byId('trip-tools').hidden = busy || !plan;
  for (const button of cityButtons) button.disabled = busy;
}

function groupVisits() {
  const groups = new Map();
  visits.forEach((visit, index) => {
    const code = visit.province.code;
    if (code === 'OUTSIDE') return;
    if (!groups.has(code)) {
      groups.set(code, {province: visit.province, indices: [], highlightIndex: index, stopMinutes: 0});
    }
    const group = groups.get(code);
    group.indices.push(index);
    group.stopMinutes += visit.stopMinutes;
    const forecast = condition(visit.highlight.forecast);
    const highlight = condition(visits[group.highlightIndex].highlight.forecast);
    if (forecast.priority > highlight.priority) group.highlightIndex = index;
  });
  return groups;
}

function setPlan(response) {
  const previousCode = visits[selected]?.province.code;
  if (!plan || plan.routeId !== response.routeId) {
    hiddenCities.clear();
    byId('hide-feedback').hidden = true;
    detailClosed = false;
    showCompactDetail = false;
    mapCenter = null;
    mapZoom = 1;
  }
  plan = response;
  visits = plan.provinces.map(visit => ({...visit, firstPoint: -1, stopMinutes: 0}));
  let visitIndex = -1;
  let previousProvince = null;
  routeVisits = plan.route.map((point, index) => {
    if (point.province.code !== previousProvince) {
      previousProvince = point.province.code;
      visits[++visitIndex].firstPoint = index;
    }
    if (Number.isInteger(point.stopIndex)) {
      visits[visitIndex].stopMinutes += Math.round((Date.parse(point.departureAt) - Date.parse(point.arrivalAt)) / 60000);
    }
    return visitIndex;
  });
  collectRouteWeather();
  provinceGroups = groupVisits();
  const provinces = [...provinceGroups.values()];
  byId('demo').hidden = !plan.demo;
  byId('demo-results').hidden = !plan.demo;
  byId('route-origin').textContent = trip.origin;
  byId('route-destination').textContent = trip.destination;
  byId('route-departure').textContent = time(plan.departureAt);
  byId('arrival').textContent = clock(plan.arrivalAt);
  byId('arrival-day').textContent = time(plan.arrivalAt).split(' · ')[1] ?? '';
  byId('duration-note').textContent = visits.some(visit => visit.stopMinutes) ? 'süre, mola dahil' : 'süre';
  byId('count').textContent = provinces.length + ' il';
  byId('duration').textContent = drivingLabel((Date.parse(plan.arrivalAt) - Date.parse(plan.departureAt)) / 1000);
  const totalMeters = visits.reduce((sum, visit) => sum + (visit.distanceMeters ?? 0), 0);
  byId('distance').textContent = totalMeters > 0 ? distanceLabel(totalMeters) : '—';
  byId('distance').parentElement.hidden = !(totalMeters > 0);
  const previous = provinceGroups.get(previousCode);
  const firstPrecipitation = provinces.find(group =>
    ['rain', 'snow'].includes(condition(visits[group.highlightIndex].highlight.forecast).kind)
  );
  selected = (previous ?? firstPrecipitation ?? provinces[0])?.highlightIndex ?? 0;
  renderRibbons();
  renderCities();
  selectVisit(selected);
  renderWeatherSummary();
  drawMap();
  renderStops();
}

function clearPlan() {
  plan = null;
  visits = [];
  provinceGroups = new Map();
  routeVisits = [];
  routeWeather = [];
  weatherEvents = [];
  selected = null;
  hiddenCities.clear();
  byId('hide-feedback').hidden = true;
  detailClosed = true;
  showCompactDetail = false;
  renderCities();
  byId('count').textContent = '— il';
  byId('arrival').textContent = '—';
  byId('arrival-day').textContent = '';
  renderRibbons();
  byId('route-departure').textContent = '—';
  byId('duration').textContent = '—';
  byId('distance').textContent = '—';
  byId('weather').dataset.weather = 'unavailable';
  byId('scene-city').textContent = 'Rota havası';
  byId('scene-plate').hidden = true;
  byId('scene-samples-section').hidden = true;
  byId('scene-time').textContent = '—';
  byId('scene-temp').textContent = '—';
  byId('scene-icon').replaceChildren();
  byId('scene-label').textContent = 'Tahmin bekleniyor';
  byId('scene-note').textContent = '';
  byId('scene-signals').replaceChildren();
  renderWeatherMetrics(null);
  renderVisitDetails();
  renderWeatherSummary();
  placeWeatherDetail();
  drawMap();
}

async function refreshPlan(alternativeId = null) {
  if (!trip) return;
  if (departureHasPassed(trip.date, trip.time)) {
    status(pastDepartureMessage, true);
    return;
  }
  pending?.abort();
  resetPlayback();
  extras.reset();
  closeRouteOptions();
  resetRouteOnRetry = false;
  byId('retry').textContent = 'Tekrar dene';
  byId('entry-route-reset').hidden = true;
  const fromEntry = !entry.hidden;

  const controller = new AbortController();
  pending = controller;
  setBusy(true);
  status(plan ? 'Rota güncelleniyor…' : 'Rota hesaplanıyor…');
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch('/api/v1/trip-plans', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify(tripInput(alternativeId ?? trip.routeId)),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (pending !== controller) return;
    if (!response.ok) {
      if (!alternativeId) clearPlan();
      status(body?.detail || 'Rota hesaplanamadı. Java sunucusunu kontrol et.', true, !alternativeId);
      if (response.status === 409 && !alternativeId) {
        resetRouteOnRetry = true;
        byId('retry').textContent = 'Yeni yol hesapla';
        byId('entry-route-reset').hidden = !fromEntry;
      }
      return;
    }
    if (!body?.route?.length || !body?.provinces?.length) {
      throw new Error('API returned an empty trip plan');
    }
    trip.routeId = body.routeId ?? null;
    setPlan(body);
    status('');
    if (alternativeId) byId('route-title').focus({preventScroll: true});
    if (fromEntry) {
      entry.hidden = true;
      results.hidden = false;
      status('');
      placeWeatherDetail();
      drawMap();
      panel.scrollTo({top: 0});
      byId('route-title').focus({preventScroll: true});
    }
  } catch {
    if (pending !== controller) return;
    if (!alternativeId) clearPlan();
    status('Rota verisi alınamadı. Java sunucusunu kontrol edip tekrar dene.', true, !alternativeId);
  } finally {
    clearTimeout(timeout);
    if (pending === controller) {
      pending = null;
      setBusy(false);
    }
  }
}

function renderStops() {
  byId('stops').replaceChildren(...stops.map(stop => span('rh-stop', stop.location
    + (stop.minutes ? ' · ' + stop.minutes + ' dk mola' : ' · Üzerinden geç'))));
}

function distanceLabel(meters) {
  return meters >= 1000 ? numberFormatter.format(meters / 1000) + ' km' : Math.max(1, Math.round(meters)) + ' m';
}

function drivingLabel(seconds) {
  if (seconds < 60) return '1 dk’dan az';
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? minutes + ' dk' : Math.floor(minutes / 60) + ' sa ' + (minutes % 60) + ' dk';
}

function crossingLabel(visit) {
  return visit.distanceMeters > 0
    ? distanceLabel(visit.distanceMeters) + ' · ' + drivingLabel(visit.drivingSeconds)
    : '';
}

function collectRouteWeather() {
  const events = new Map();
  routeWeather = plan.route.map((point, pointIndex) => {
    for (const reading of point.weather) {
      for (const signal of weatherSignals(reading.forecast)) {
        const strength = signalStrength(signal.key, reading.forecast);
        const existing = events.get(signal.key);
        if (!existing || strength > existing.strength) {
          events.set(signal.key, {signal, reading, pointIndex, visitIndex: routeVisits[pointIndex], strength});
        }
      }
    }
    return weatherSignals(point.weather[0]?.forecast)[0];
  });
  weatherEvents = [...events.values()].sort((a, b) => b.signal.priority - a.signal.priority);
}

function eventDetail(signal, forecast) {
  switch (signal.key) {
    case 'COLD': return temperature(forecast);
    case 'WIND': return numberFormatter.format(forecast.windGustKmh) + ' km/sa';
    // The forecast can call it fog while visibility is still kilometres; only quote a figure that backs the warning.
    case 'FOG': return forecast.visibilityMeters < 1000 ? visibilityLabel(forecast.visibilityMeters) + ' görüş' : '';
    case 'RAIN':
    case 'FREEZING_RAIN': return forecast.precipitationMm > 0 ? numberFormatter.format(forecast.precipitationMm) + ' mm' : '';
    case 'SNOW': return forecast.snowfallCm > 0 ? numberFormatter.format(forecast.snowfallCm) + ' cm' : '';
    default: return '';
  }
}

function renderWeatherSummary() {
  byId('route-summary').hidden = !plan;
  const missing = plan?.route.some(point => point.weather.some(reading => condition(reading.forecast).priority === -1));
  byId('weather-highlights').replaceChildren(...weatherEvents.map(({signal, reading, visitIndex}) => {
    const visit = visits[visitIndex];
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rh-weather-highlight';
    button.style.setProperty('--signal-color', signal.color);
    const symbol = span('rh-highlight-icon', '');
    symbol.append(icon(signal.icon));
    const label = span('rh-highlight-text', '');
    const detail = eventDetail(signal, reading.forecast);
    const eventLabel = reading.forecast.condition === signal.key
      ? weatherText(reading.forecast, signal.label) : signal.label;
    const place = visit.province.code === 'OUTSIDE' ? 'Rota üzerinde' : visit.province.name;
    label.append(span('rh-highlight-title', eventLabel + (detail ? ' · ' + detail : '')),
      span('rh-highlight-time', place + ' · ' + time(reading.at)));
    button.append(symbol, label, icon('chevron-right'));
    button.addEventListener('click', () => {
      openVisit(visitIndex, reading);
      const city = cityButtons.find(button => button.dataset.province === visit.province.code);
      (city ?? byId('scene-city')).focus();
    });
    row.append(button);
    return row;
  }));
  byId('coverage').textContent = missing
    ? 'Rotanın bazı bölümleri için tahmin bulunamadı.'
    : weatherEvents.length ? '' : 'Rota tahmininde öne çıkan hava koşulu yok.';
}

function forecastLabel(forecast) {
  const weather = condition(forecast);
  const label = weatherText(forecast, weather.label);
  return Number.isFinite(forecast?.temperatureC) ? temperature(forecast) + ' · ' + label : label;
}

function renderCities() {
  const endpointProvinces = new Set([visits[0]?.province.code, visits.at(-1)?.province.code]);
  const rows = [...provinceGroups.values()].map((group, index) => {
    if (hiddenCities.has(group.province.code)) return null;
    const first = visits[group.indices[0]];
    const {at, forecast} = visits[group.highlightIndex].highlight;
    const firstTime = time(first.from);
    const weather = condition(forecast);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rh-city-button';
    button.dataset.province = group.province.code;
    const details = span('rh-city-weather', '');
    details.style.setProperty('--weather-accent', tint(forecast));
    const heading = span('rh-city-weather-main', '');
    if (weather.icon) heading.append(icon(weatherIcon(forecast, at, visitLongitude(visits[group.highlightIndex]))));
    heading.append(span('', Number.isFinite(forecast?.temperatureC) ? temperature(forecast) : '—'));
    details.append(heading, span('rh-city-condition', weatherText(forecast, weather.label)));
    const forecastTime = time(at);
    if (weather.kind !== 'unavailable' && forecastTime !== firstTime) {
      details.append(span('rh-city-forecast-time', 'Tahmin · ' + forecastTime));
    }
    const extra = weatherSignals(forecast).find(signal => signal.key !== forecast.condition);
    if (extra) details.append(signalPill(extra));
    const entryLabel = first.firstPoint === 0 ? 'Çıkış'
      : group.indices.length > 1 ? 'İlk il girişi' : 'İl girişi';
    const entryClock = span('rh-city-clock', clock(first.from));
    entryClock.title = entryLabel + ' · ' + firstTime;
    const rail = span('rh-city-rail', '');
    rail.setAttribute('aria-hidden', 'true');
    const stretch = band(forecast);
    if (stretch.key !== 'none') rail.style.setProperty('--rail', stretch.color);
    const badge = span('rh-plate', plateCode(group.province));
    badge.setAttribute('aria-hidden', 'true');
    const main = span('rh-city-main', '');
    const place = span('rh-city-meta', '');
    const totalMeters = group.indices.reduce((sum, index) => sum + (visits[index].distanceMeters ?? 0), 0);
    const totalSeconds = group.indices.reduce((sum, index) => sum + (visits[index].drivingSeconds ?? 0), 0);
    const crossing = crossingLabel({distanceMeters: totalMeters, drivingSeconds: totalSeconds});
    const shortCrossing = totalMeters > 0 && totalMeters <= shortCrossingMaxMeters
      && !endpointProvinces.has(group.province.code) && !group.stopMinutes
      && group.indices.every(index => Number.isFinite(visits[index].distanceMeters));
    if (crossing) place.append(span('rh-city-time', crossing));
    if (group.indices.length > 1) {
      const entries = span('rh-city-time', group.indices.length + ' kez giriliyor');
      entries.title = 'Yol bu ilin sınırına ' + group.indices.length + ' kez giriyor; mesafe ve süre toplamdır.';
      place.append(entries);
    }
    if (shortCrossing) {
      const brief = span('rh-crossing-tag', 'kısa geçiş');
      brief.title = 'Yol bu ilin içinde 5 km’den az kalıyor.';
      place.append(brief);
    }
    const name = span('rh-city-meta', '');
    name.append(span('rh-city-name', group.province.name));
    if (group.stopMinutes) {
      const stopTag = span('rh-stop-tag', '');
      stopTag.append(icon('cup'), span('', group.stopMinutes + ' dk mola'));
      name.append(stopTag);
    }
    main.append(name, place);
    button.append(entryClock, rail, badge, main, details);
    button.addEventListener('click', () => openVisit(group.highlightIndex));
    button.setAttribute('aria-pressed', String(group.province.code === visits[selected]?.province.code));
    button.disabled = Boolean(pending);
    const item = document.createElement('li');
    const controls = document.createElement('div');
    controls.className = 'rh-city-row';
    const menu = document.createElement('details');
    menu.className = 'rh-city-menu';
    const more = document.createElement('summary');
    more.append(icon('ellipsis'));
    more.setAttribute('aria-label', group.province.name + ' satırı seçenekleri');
    const hide = action('Listeden gizle', () => hideCity(group.province.code));
    menu.append(more, hide);
    controls.append(button, menu);
    item.append(controls);
    return {item, button, shortCrossing, reentered: group.indices.length > 1};
  }).filter(Boolean);
  cityButtons = rows.map(row => row.button);
  byId('cities').replaceChildren(...rows.map(row => row.item));
  // Spelled out under the list: the row hints are hover tooltips, which a phone never shows.
  const notes = [];
  if (rows.some(row => row.reentered)) {
    notes.push('“Kez giriliyor”: yol il sınırından çıkıp yeniden giriyor; mesafe ve süre toplamdır.');
  }
  if (rows.some(row => row.shortCrossing)) notes.push('“Kısa geçiş”: yol bu ilin içinde 5 km’den az kalıyor.');
  byId('short-crossing-note').textContent = notes.join(' ');
  byId('short-crossing-note').hidden = !notes.length;
  renderHiddenCities();
  placeWeatherDetail();
}

function action(label, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'rh-button rh-secondary';
  button.textContent = label;
  button.addEventListener('click', handler);
  return button;
}

let lastHidden;
function hideCity(code) {
  hiddenCities.add(code);
  lastHidden = code;
  if (visits[selected]?.province.code === code) {
    detailClosed = true;
    showCompactDetail = false;
  }
  renderCities();
  byId('hide-message').textContent = provinceGroups.get(code).province.name + ' kartı gizlendi.';
  byId('hide-feedback').hidden = false;
  byId('undo-hide').focus();
}

function restoreCity(code) {
  hiddenCities.delete(code);
  if (code === lastHidden) byId('hide-feedback').hidden = true;
  renderCities();
  cityButtons.find(button => button.dataset.province === code)?.focus();
}

function renderHiddenCities() {
  const list = byId('hidden-cities');
  list.hidden = hiddenCities.size === 0;
  if (list.hidden) list.open = false;
  byId('hidden-list').replaceChildren(...[...hiddenCities].map(code => {
    const item = document.createElement('li');
    const name = provinceGroups.get(code)?.province.name;
    if (name) item.append(span('', name), action('Göster', () => restoreCity(code)));
    return item;
  }));
}

function placeWeatherDetail() {
  const open = Boolean(plan) && showCompactDetail && !detailClosed && entry.hidden;
  const changed = weatherDetail.hidden === open;
  weatherDetail.hidden = !open;
  panel.dataset.page = open ? 'detail' : 'list';
  if (changed) panel.scrollTo({top: 0});
  markRibbonSelection();
}

function renderVisitDetails(group) {
  const disclosure = byId('visit-details');
  const visible = Boolean(group);
  disclosure.hidden = !visible;
  if (!visible) {
    disclosure.open = false;
    return;
  }
  if (disclosure.dataset.province !== group.province.code) disclosure.open = false;
  disclosure.dataset.province = group.province.code;
  byId('visit-summary').textContent = group.indices.length === 1 ? 'Geçiş ayrıntıları'
    : group.province.name + ' · ' + group.indices.length + ' kez giriliyor';
  const rows = group.indices.map(index => {
    const visit = visits[index];
    const from = time(visit.from);
    const to = time(visit.to);
    const item = document.createElement('li');
    item.append(span('rh-city-time', from === to ? from : from + '–' + to));
    const crossing = crossingLabel(visit);
    if (crossing) item.append(span('', crossing));
    item.append(span('', forecastLabel(visit.highlight.forecast)));
    return item;
  });
  byId('visit-list').replaceChildren(...rows);
}

function openVisit(index, reading) {
  resetPlayback();
  detailClosed = false;
  showCompactDetail = true;
  selectVisit(index, reading);
}

function span(className, text) {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  return element;
}

function signalPill(signal) {
  const pill = span('rh-weather-pill', '');
  pill.style.setProperty('--signal-color', signal.color);
  pill.append(icon(signal.icon), span('', signal.label));
  return pill;
}

function visibilityLabel(meters) {
  return meters === 0 ? '0 m' : distanceLabel(meters);
}

function renderWeatherMetrics(forecast) {
  const entries = [
    ['Yağış olasılığı', forecast?.precipitationProbabilityPercent, value => '%' + numberFormatter.format(value)],
    ['Saatlik yağış', forecast?.precipitationMm, value => numberFormatter.format(value) + ' mm'],
    ['Saatlik kar', forecast?.snowfallCm > 0 ? forecast.snowfallCm : null, value => numberFormatter.format(value) + ' cm'],
    ['Rüzgâr hamlesi', forecast?.windGustKmh, value => numberFormatter.format(value) + ' km/sa'],
    ['Görüş mesafesi', forecast?.visibilityMeters, visibilityLabel],
  ];
  const metrics = byId('scene-metrics');
  metrics.replaceChildren(...entries.flatMap(([label, value, format]) => {
    if (!Number.isFinite(value)) return [];
    const row = document.createElement('div');
    const name = document.createElement('dt');
    const reading = document.createElement('dd');
    name.textContent = label;
    reading.textContent = format(value);
    row.append(name, reading);
    return [row];
  }));
  metrics.hidden = !metrics.childElementCount;
}

function selectVisit(index, reading = visits[index].highlight) {
  selected = index;
  const visit = visits[index];
  const {at, forecast} = reading;
  const weather = condition(forecast);
  byId('weather').dataset.weather = weather.kind;
  byId('weather').style.setProperty('--weather-accent', tint(forecast));
  byId('scene-plate').textContent = plateCode(visit.province);
  byId('scene-plate').hidden = !plateCode(visit.province);
  byId('scene-city').textContent = visit.province.name;
  byId('scene-time').textContent = time(at);
  byId('scene-temp').textContent = temperature(forecast);
  byId('scene-icon').replaceChildren(...(weather.icon ? [icon(weatherIcon(forecast, at, visitLongitude(visit)))] : []));
  byId('scene-label').textContent = weatherText(forecast, weather.label);
  const passageLabel = visit.firstPoint === 0 ? 'Seçilen çıkış' : 'Tahmini il girişi';
  byId('scene-note').textContent = weather.kind === 'unavailable' ? 'Bu nokta için tahmin yok.'
    : [passageLabel + ' ' + time(visit.from), crossingLabel(visit)].filter(Boolean).join(' · ');
  byId('scene-signals').replaceChildren(...weatherSignals(forecast).filter(signal => signal.key !== forecast.condition).map(signalPill));
  renderWeatherMetrics(forecast);
  renderSamples(index, at);
  cityButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.province === visit.province.code)));
  renderVisitDetails(provinceGroups.get(visit.province.code));
  placeWeatherDetail();
  markRibbonSelection();
  drawSelectedSegments();
  drawMarkers();
}

function renderSamples(index, at) {
  const section = byId('scene-samples-section');
  const visit = visits[index];
  let items = plan.route.flatMap((point, position) => routeVisits[position] === index ? [point] : []);
  section.hidden = items.length < 2 || visit.province.code === 'OUTSIDE';
  if (section.hidden) return;
  const chosen = items.findIndex(point => point.weather.some(reading => reading.at === at));
  if (items.length > 6) {
    const picks = new Set(Array.from({length: 6}, (_, step) => Math.round(step * (items.length - 1) / 5)));
    if (chosen >= 0 && !picks.has(chosen)) {
      const nearest = [...picks].slice(1, -1).reduce((best, pick) =>
        Math.abs(pick - chosen) < Math.abs(best - chosen) ? pick : best);
      picks.delete(nearest);
      picks.add(chosen);
    }
    items = [...picks].sort((a, b) => a - b).map(pick => items[pick]);
  }
  byId('scene-samples-title').textContent = visit.province.name + ' boyunca';
  byId('scene-samples').replaceChildren(...items.map(point => {
    const reading = point.weather.find(item => item.at === at) ?? point.weather[0];
    const weather = condition(reading.forecast);
    const column = document.createElement('button');
    column.type = 'button';
    column.className = 'rh-sample';
    column.setAttribute('aria-pressed', String(reading.at === at));
    column.append(span('rh-sample-time', clock(reading.at)));
    if (weather.icon) {
      const symbol = icon(weatherIcon(reading.forecast, reading.at, point.coordinate.longitude));
      symbol.style.color = tint(reading.forecast);
      column.append(symbol);
    }
    const visibility = reading.forecast.visibilityMeters;
    column.append(span('rh-sample-temp', temperature(reading.forecast)),
      span('rh-sample-note', Number.isFinite(visibility) ? visibilityLabel(visibility) : weather.label));
    column.setAttribute('aria-label', clock(reading.at) + ', ' + weatherText(reading.forecast, weather.label)
      + ', ' + temperature(reading.forecast));
    column.addEventListener('click', () => selectVisit(index, reading));
    return column;
  }));
}

function fraction(at) {
  const value = typeof at === 'number' ? at : Date.parse(at);
  return Math.max(0, Math.min(1, (value - ribbon.start) / ribbon.total));
}

function ribbonModel() {
  const start = Date.parse(plan.departureAt);
  const total = Date.parse(plan.arrivalAt) - start;
  if (!(total > 0)) return null;
  ribbon = {start, total};
  const samples = plan.route.flatMap(point => {
    const value = point.weather[0]?.forecast.temperatureC;
    if (!Number.isFinite(value)) return [];
    const at = fraction(point.arrivalAt);
    const until = fraction(point.departureAt);
    return until > at ? [[at, value], [until, value]] : [[at, value]];
  });
  const runs = [];
  const push = (kind, from, to) => {
    if (!(to > from)) return;
    const last = runs.at(-1);
    if (last?.kind.key === kind.key) last.to = to;
    else runs.push({kind, from, to});
  };
  plan.route.forEach((point, index) => {
    const at = fraction(point.arrivalAt);
    const until = fraction(point.departureAt);
    push(stopKind, at, until);
    const next = plan.route[index + 1];
    if (next) push(band(point.weather.at(until > at ? -1 : 0)?.forecast), until, fraction(next.arrivalAt));
  });
  const segments = [];
  visits.forEach((visit, index) => {
    const from = fraction(visit.from);
    const to = index + 1 < visits.length ? fraction(visits[index + 1].from) : 1;
    const last = segments.at(-1);
    if (last && (visit.province.code === 'OUTSIDE' || to - from < .004 || last.code === visit.province.code)) {
      last.to = to;
      return;
    }
    segments.push({index, code: visit.province.code, name: visit.province.name, plate: plateCode(visit.province), from, to});
  });
  const hour = 3_600_000;
  const step = total <= 10 * hour ? hour : total <= 20 * hour ? 2 * hour : 4 * hour;
  const hours = [];
  for (let at = Math.ceil(start / step) * step; at < start + total; at += step) {
    const position = fraction(at);
    if (position > .06 && position < .94) hours.push({at, position});
  }
  return Object.assign(ribbon, {samples, runs, segments, hours});
}

function buildRibbon() {
  const root = span('rh-ribbon', '');
  const track = span('rh-ribbon-track', '');
  const {samples, runs, segments, hours} = ribbon;
  if (samples.length > 1) {
    const values = samples.map(([, value]) => value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const padding = Math.max(1, (high - low) * .08);
    const y = value => 100 - (value - low + padding) / (high - low + 2 * padding) * 100;
    const curve = samples.map(([at, value], index) =>
      (index ? 'L' : 'M') + (at * 1000).toFixed(1) + ' ' + y(value).toFixed(1)).join('');
    const chart = svg('svg', {viewBox: '0 0 1000 100', preserveAspectRatio: 'none', role: 'img',
      'aria-label': 'Yol boyunca sıcaklık, en düşük ' + numberFormatter.format(low) + ', en yüksek '
        + numberFormatter.format(high) + ' derece'});
    chart.append(svg('path', {class: 'rh-ribbon-area', d: curve + 'L1000 100L0 100Z'}),
      svg('path', {class: 'rh-ribbon-line', d: curve}));
    const plot = span('rh-ribbon-plot', '');
    plot.append(chart);
    for (const [kind, value] of [['min', low], ['max', high]]) {
      const dot = span('rh-ribbon-dot', '');
      dot.dataset.kind = kind;
      dot.style.left = samples.find(sample => sample[1] === value)[0] * 100 + '%';
      dot.style.top = y(value) + '%';
      plot.append(dot);
    }
    track.append(plot);
    ribbon.range = numberFormatter.format(low) + '° – ' + numberFormatter.format(high) + '°';
    const head = span('rh-ribbon-head', '');
    head.append(span('', 'Yol boyunca hava'), span('', ribbon.range));
    root.append(head);
  }
  const strip = span('rh-ribbon-band', '');
  strip.setAttribute('role', 'img');
  strip.setAttribute('aria-label', 'Hava şeridi: ' + runs.map(run => run.kind.label).join(', '));
  strip.append(...runs.map(run => {
    const piece = span('', '');
    piece.style.flex = ((run.to - run.from) * 1000).toFixed(2) + ' 1 0';
    piece.style.background = run.kind.color;
    piece.dataset.kind = run.kind.key;
    piece.title = run.kind.label + ' · ' + clock(ribbon.start + run.from * ribbon.total) + '–'
      + clock(ribbon.start + run.to * ribbon.total);
    return piece;
  }));
  const selection = span('rh-ribbon-select', '');
  selection.hidden = true;
  const playhead = span('rh-ribbon-playhead', '');
  playhead.hidden = true;
  track.append(strip, selection, playhead);
  const names = span('rh-ribbon-provinces', '');
  names.append(...segments.map(segment => {
    const share = segment.to - segment.from;
    // A sliver narrower than a fingertip is a hit target nobody can aim at; the list and map chips reach it.
    if (share < .03) {
      const sliver = span('rh-ribbon-sliver', '');
      sliver.style.flex = (share * 1000).toFixed(2) + ' 1 0';
      sliver.title = segment.name;
      sliver.setAttribute('aria-hidden', 'true');
      return sliver;
    }
    const piece = document.createElement('button');
    piece.type = 'button';
    piece.style.flex = (share * 1000).toFixed(2) + ' 1 0';
    piece.dataset.visit = segment.index;
    piece.setAttribute('aria-label', segment.name + ', ' + clock(ribbon.start + segment.from * ribbon.total));
    piece.title = segment.name;
    if (share >= .035) piece.append(segment.plate || segment.name);
    if (segment.plate && share * 880 >= 34 + segment.name.length * 6.5) {
      piece.append(span('rh-ribbon-name', ' ' + segment.name));
    }
    // Keyboard activation lands here; pointer taps are resolved by position below.
    piece.addEventListener('click', event => {
      if (event.detail === 0 && provinceGroups.has(segment.code)) openVisit(segment.index);
    });
    return piece;
  }));
  // A tap anywhere on the curve, band or names picks the province under the finger. Narrow provinces
  // count as at least 44 px wide, and the narrowest candidate wins, so a short stretch stays reachable.
  const pickAt = event => {
    if (event.detail === 0) return;
    const {left, width} = track.getBoundingClientRect();
    if (!width) return;
    let best = null;
    for (const segment of segments) {
      if (segment.to - segment.from < .03 || !provinceGroups.has(segment.code)) continue;
      const from = left + segment.from * width;
      const to = left + segment.to * width;
      const pad = Math.max(0, (44 - (to - from)) / 2);
      if (event.clientX >= from - pad && event.clientX <= to + pad && (!best || to - from < best.size)) {
        best = {segment, size: to - from};
      }
    }
    if (best) openVisit(best.segment.index);
  };
  track.addEventListener('click', pickAt);
  names.addEventListener('click', pickAt);
  const axis = span('rh-ribbon-axis', '');
  axis.setAttribute('aria-hidden', 'true');
  axis.append(span('', clock(ribbon.start)), ...hours.map(({at, position}) => {
    const mark = span('', clock(at));
    mark.dataset.hour = 'true';
    mark.style.left = position * 100 + '%';
    return mark;
  }), span('', clock(ribbon.start + ribbon.total)));
  root.append(track, names, axis);
  return root;
}

function renderRibbons() {
  ribbon = plan ? ribbonModel() : null;
  byId('dock').hidden = !plan;
  byId('ribbon-panel').hidden = !ribbon;
  for (const slot of ribbonSlots) slot.replaceChildren(...(ribbon ? [buildRibbon()] : []));
  const kinds = new Map((ribbon?.runs ?? []).map(run => [run.kind.key, run.kind]));
  byId('map-legend').hidden = !kinds.size;
  byId('map-weather-key').replaceChildren(...[...kinds.values()].map(kind => {
    const item = document.createElement('li');
    const swatch = span('rh-legend-swatch', '');
    swatch.style.background = kind.color;
    swatch.dataset.kind = kind.key;
    item.append(swatch, kind.label);
    return item;
  }));
  byId('play-time').textContent = ribbon?.range ? 'Sıcaklık ' + ribbon.range : '';
}

function markRibbonSelection() {
  if (!ribbon) return;
  const open = !weatherDetail.hidden;
  const position = ribbon.segments.findLastIndex(segment => segment.index <= selected);
  const segment = ribbon.segments[position];
  for (const slot of ribbonSlots) {
    const selection = slot.querySelector('.rh-ribbon-select');
    if (!selection) continue;
    selection.hidden = !open || !segment;
    if (segment) {
      selection.style.left = segment.from * 100 + '%';
      selection.style.width = (segment.to - segment.from) * 100 + '%';
    }
    slot.querySelectorAll('.rh-ribbon-provinces > *').forEach((piece, index) => {
      if (piece.tagName === 'BUTTON') piece.setAttribute('aria-pressed', String(open && index === position));
    });
  }
}

function markRibbonPlayhead(position) {
  for (const slot of ribbonSlots) {
    const playhead = slot.querySelector('.rh-ribbon-playhead');
    if (!playhead) continue;
    playhead.hidden = position == null;
    if (position != null) playhead.style.left = position * 100 + '%';
  }
}

function svg(tag, attributes, label) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (label) element.textContent = label;
  return element;
}

function icon(name) {
  const element = svg('svg', {class: 'rh-icon', 'aria-hidden': 'true', focusable: 'false'});
  element.append(svg('use', {href: './icons.svg?v=gece16#' + name}));
  return element;
}

function mercator([longitude, latitude]) {
  const radians = Math.PI / 180;
  return [longitude * radians, -Math.log(Math.tan(Math.PI / 4 + latitude * radians / 2))];
}

function line(coordinates) {
  return coordinates.map(([x, y], index) => (index ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
}

function closeRouteOptions() {
  optionRequest?.abort();
  optionRequest = null;
  byId('route-options').hidden = true;
  byId('route-choices').setAttribute('aria-expanded', 'false');
}

function renderRouteOptions(options) {
  const paths = options.map(option => option.geometry.map(point => mercator([point.longitude, point.latitude])));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const points of paths) {
    for (const [x, y] of points) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const scale = Math.min(280 / Math.max(maxX - minX, 1e-6), 90 / Math.max(maxY - minY, 1e-6));
  const project = ([x, y]) => [150 + (x - (minX + maxX) / 2) * scale, 55 + (y - (minY + maxY) / 2) * scale];
  const cards = options.map((option, index) => {
    const card = document.createElement('article');
    card.className = 'rh-compare-card';
    const title = document.createElement('h3');
    const current = option.id === plan.routeId;
    title.textContent = current ? 'Seçili rota' : 'Rota ' + (index + 1);
    const path = svg('svg', {viewBox: '0 0 300 110', class: 'rh-route-preview', 'aria-hidden': 'true'});
    path.append(svg('path', {d: line(paths[index].map(project))}));
    const stats = document.createElement('p');
    stats.textContent = (option.distanceMeters == null ? '' : distanceLabel(option.distanceMeters) + ' · ')
      + 'Tahmini sürüş ' + drivingLabel(option.drivingSeconds);
    const provinces = document.createElement('p');
    provinces.textContent = option.provinces.join(' → ');
    card.append(title, path, stats, provinces);
    if (!current && option.id) {
      card.append(action('Bu rotayı seç', () => refreshPlan(option.id)));
    }
    return card;
  });
  byId('route-options-list').replaceChildren(...cards);
}

async function openRouteOptions() {
  if (!byId('route-options').hidden) {
    closeRouteOptions();
    return;
  }
  if (!plan || pending) return;
  if (departureHasPassed(trip.date, trip.time)) {
    status(pastDepartureMessage, true);
    return;
  }
  const controller = new AbortController();
  optionRequest = controller;
  byId('route-options').hidden = false;
  byId('route-choices').setAttribute('aria-expanded', 'true');
  byId('route-options-list').replaceChildren();
  byId('route-options-status').textContent = 'Yol seçenekleri aranıyor…';
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch('/api/v1/trip-plans/routes', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(tripInput()),
      signal: controller.signal,
    });
    const options = await response.json();
    if (optionRequest !== controller) return;
    if (!response.ok || !Array.isArray(options) || !options.length) throw new Error();
    renderRouteOptions(options);
    byId('route-options-status').textContent = options.length > 1 ? 'Hava tahmini seçtiğin yol için hesaplanır.'
      : 'Bu plan için tek yol bulundu. Farklı bir yoldan gitmek için ara nokta ekleyebilirsin.';
  } catch {
    if (optionRequest === controller) {
      byId('route-options-status').textContent = 'Yol seçenekleri alınamadı. Paneli kapatıp tekrar dene.';
    }
  } finally {
    clearTimeout(timeout);
  }
}

function fitView(road, width, height, minSpan = .018) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const coordinate of road.length ? road : turkeyBounds) {
    const [x, y] = mercator(coordinate);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return {
    center: [(minX + maxX) / 2, (minY + maxY) / 2],
    scale: Math.min(width / Math.max(minSpan, (maxX - minX) * (road.length ? 1.33 : 1.08)),
      height / Math.max(minSpan, (maxY - minY) * (road.length ? 1.8 : 1.15))),
  };
}

function prepareMapVectors() {
  const project = coordinate => mercator(coordinate).map(value => value * mapVectorScale);
  const land = svg('path', {
    class: 'rh-country rh-turkey',
    d: provinceMap.land.map(ring => line(ring.map(project)) + 'Z').join(' '),
  });
  const neighbors = countries.filter(country => country.id !== 'TUR').map(({coordinates: polygons}) =>
    svg('path', {class: 'rh-country', d: polygons.flatMap(polygon =>
      polygon.map(ring => line(ring.map(project)) + 'Z')).join(' ')}));
  byId('borders').replaceChildren(...neighbors, land);
  byId('province-lines').setAttribute('d', provinceMap.borders.map(border => line(border.map(project))).join(' '));
}

function drawMap() {
  const {width, height} = geo.getBoundingClientRect();
  if (!width || !height) return;
  const coordinates = plan?.route.map(({coordinate}) => [coordinate.longitude, coordinate.latitude]) ?? [];
  const road = plan?.geometry?.map(({longitude, latitude}) => [longitude, latitude]) ?? coordinates;
  const dock = byId('dock');
  const inset = plan && wideLayout.matches ? dock.offsetHeight + 24 : 0;
  // On a phone the control column covers the right edge; keep the route clear of it.
  const side = plan && !wideLayout.matches ? 56 : 0;
  const fit = fitView(road, Math.max(120, width - side), Math.max(120, height - inset));
  const [centerX, centerY] = mapCenter
    ?? [fit.center[0] + side / 2 / fit.scale, fit.center[1] + inset / 2 / fit.scale];
  const scale = fit.scale * mapZoom;
  mapView = {width, height, centerX, centerY, scale, fitScale: fit.scale, inset, side};
  const transform = 'translate(' + (width / 2 - centerX * scale) + ' ' + (height / 2 - centerY * scale)
    + ') scale(' + scale / mapVectorScale + ')';
  byId('borders').setAttribute('transform', transform);
  byId('province-overlay').setAttribute('transform', transform);
  if (roadLayer) mapTiles.draw(mapView);
  else mapTiles.clear();
  points = coordinates.map(projectMapCoordinate);
  shape = road.map(projectMapCoordinate);
  shapeDistances = [];
  let distance = 0;
  shape.forEach(([x, y], index) => {
    if (index) distance += Math.hypot(x - shape[index - 1][0], y - shape[index - 1][1]);
    shapeDistances.push(distance);
  });
  const route = line(shape);
  byId('route-edge').setAttribute('d', route);
  byId('route-line').setAttribute('d', route);
  drawWeatherLayer();
  drawSelectedSegments();
  drawMarkers();
  if (travelerPosition) drawTraveler();
}

function projectMapCoordinate(coordinate) {
  const {width, height, centerX, centerY, scale} = mapView;
  const [x, y] = mercator(coordinate);
  return [width / 2 + (x - centerX) * scale, height / 2 + (y - centerY) * scale];
}

function labelBox(x, y, halfWidth, halfHeight) {
  return {left: x - halfWidth, right: x + halfWidth, top: y - halfHeight, bottom: y + halfHeight};
}

function overlaps(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function drawProvinceLabels() {
  const layer = byId('province-labels');
  if (!mapView) {
    layer.replaceChildren();
    return;
  }
  const {left, top, width, height} = geo.getBoundingClientRect();
  const viewport = {left: 0, top: 0, right: width, bottom: height};
  const occupied = [];
  for (const control of geo.parentElement.querySelectorAll('.rh-map-controls, .rh-dock, .rh-map-credit')) {
    const rect = control.getBoundingClientRect();
    if (rect.width && rect.height) {
      occupied.push({left: rect.left - left, right: rect.right - left, top: rect.top - top, bottom: rect.bottom - top});
    }
  }
  for (const chip of geo.querySelectorAll('#rh-weather-chips rect')) {
    const x = Number(chip.getAttribute('x'));
    const y = Number(chip.getAttribute('y'));
    occupied.push({left: x - 3, right: x + Number(chip.getAttribute('width')) + 3, top: y - 3, bottom: y + Number(chip.getAttribute('height')) + 3});
  }
  for (const dot of geo.querySelectorAll('#rh-route-labels circle, #rh-weather-markers circle')) {
    const x = Number(dot.getAttribute('cx'));
    const y = Number(dot.getAttribute('cy'));
    const radius = Number(dot.getAttribute('r')) + 3;
    occupied.push(labelBox(x, y, radius, radius));
  }
  for (let index = 1; index < shape.length; index++) {
    const [x, y] = shape[index];
    const [previousX, previousY] = shape[index - 1];
    const segment = {
      left: Math.min(x, previousX) - 4, right: Math.max(x, previousX) + 4,
      top: Math.min(y, previousY) - 4, bottom: Math.max(y, previousY) + 4,
    };
    if (overlaps(segment, viewport)) occupied.push(segment);
  }

  const font = getComputedStyle(geo).fontFamily;
  const namedWaypoints = new Set();
  labelMeasure.font = '700 12px ' + font;
  for (const marker of byId('route-labels').querySelectorAll('text')) {
    const x = Number(marker.getAttribute('x'));
    const y = Number(marker.getAttribute('y'));
    const rect = labelBox(x, y - 4, labelMeasure.measureText(marker.textContent).width / 2 + 3, 8);
    if (!overlaps(rect, viewport)) continue;
    occupied.push(rect);
    namedWaypoints.add(marker.textContent.replace(/ il sınırı$/u, '').toLocaleLowerCase('tr'));
  }

  const orderedLabels = [...provinceLabels].sort(([a], [b]) =>
    Number(provinceGroups.has(b)) - Number(provinceGroups.has(a)));
  const labels = [];
  labelMeasure.font = '600 11px ' + font;
  for (const [code, name, ...anchors] of orderedLabels) {
    if (namedWaypoints.has(name.toLocaleLowerCase('tr'))) continue;
    const halfWidth = labelMeasure.measureText(name).width / 2 + 3;
    for (const anchor of anchors) {
      const [x, y] = projectMapCoordinate(anchor);
      const rect = labelBox(x, y, halfWidth, 7);
      if (rect.left < 2 || rect.right > width - 2 || rect.top < 2 || rect.bottom > height - 2
        || occupied.some(other => overlaps(rect, other))) continue;
      occupied.push(rect);
      labels.push(svg('text', {x, y, class: 'rh-province-label', 'data-on-route': provinceGroups.has(code)}, name));
      break;
    }
  }
  layer.replaceChildren(...labels);
}

function splitRoad(first, last) {
  const midpoint = (shapeDistances[first] + shapeDistances[last]) / 2;
  let index = first;
  while (index + 1 < last && shapeDistances[index + 1] < midpoint) index++;
  const [x, y] = shape[index];
  const [nextX, nextY] = shape[index + 1];
  const span = shapeDistances[index + 1] - shapeDistances[index];
  const ratio = span > 0 ? (midpoint - shapeDistances[index]) / span : 0;
  const middle = [x + (nextX - x) * ratio, y + (nextY - y) * ratio];
  return [[...shape.slice(first, index + 1), middle], [middle, ...shape.slice(index + 1, last + 1)]];
}

function drawWeatherLayer() {
  const paths = new Map();
  function add(signal, segment) {
    if (!signal) return;
    if (!paths.has(signal.key)) paths.set(signal.key, {signal, lines: []});
    paths.get(signal.key).lines.push(line(segment));
  }
  for (let i = 1; i < routeWeather.length; i++) {
    const before = routeWeather[i - 1];
    const after = routeWeather[i];
    if (!before && !after) continue;
    const first = shapeIndex(i - 1);
    const last = shapeIndex(i);
    if (last <= first || shapeDistances[last] === shapeDistances[first]) continue;
    if (before?.key === after?.key) {
      add(before, shape.slice(first, last + 1));
    } else {
      const [left, right] = splitRoad(first, last);
      add(before, left);
      add(after, right);
    }
  }
  byId('route-weather').replaceChildren(...[...paths.values()].map(({signal, lines}) => svg('path', {
    class: 'rh-weather-line', 'data-signal': signal.key, stroke: signal.color, color: signal.color, d: lines.join(' '),
  })));
  const markers = [];
  const positions = [];
  const {width, height} = mapView;
  for (const {signal, pointIndex} of weatherEvents) {
    const [x, y] = points[pointIndex];
    const top = y - 18;
    if (x < 17 || x > width - 17 || top < 53 || top > height - 70 - (mapView.inset ?? 0)) continue;
    if (positions.some(([otherX, otherY]) => Math.hypot(x - otherX, top - otherY) < 34)) continue;
    positions.push([x, top]);
    const marker = svg('g', {class: 'rh-weather-marker', 'aria-hidden': 'true', color: signal.color});
    marker.append(svg('path', {d: 'M' + x + ' ' + y + 'V' + top}),
      svg('circle', {cx: x, cy: top, r: 11}));
    const symbol = svg('svg', {x: x - 7.5, y: top - 7.5, width: 15, height: 15,
      viewBox: '0 0 24 24', class: 'rh-icon'});
    symbol.append(svg('use', {href: './icons.svg?v=gece16#' + signal.icon, width: 24, height: 24}));
    marker.append(symbol);
    markers.push(marker);
  }
  byId('weather-markers').replaceChildren(...markers);
}

function queueMapDraw() {
  if (mapFrame) return;
  mapFrame = requestAnimationFrame(() => {
    mapFrame = 0;
    drawMap();
  });
}

function zoomMap(multiplier) {
  mapZoom = Math.max(.5, Math.min(32, mapZoom * multiplier));
  queueMapDraw();
}

function focusSelectedMap() {
  const group = provinceGroups.get(visits[selected]?.province.code);
  if (!mapView || !group) return;
  const coordinates = group.indices.flatMap(index => {
    const next = visits[index + 1]?.firstPoint;
    const last = next === undefined ? plan.route.length - 1 : next - (plan.demo ? 0 : 1);
    return plan.geometry.slice(shapeIndex(visits[index].firstPoint), shapeIndex(last) + 1)
      .map(point => [point.longitude, point.latitude]);
  });
  if (coordinates.length < 2) return;
  const fit = fitView(coordinates, Math.max(120, mapView.width - mapView.side),
    Math.max(120, mapView.height - mapView.inset), .0006);
  mapCenter = [fit.center[0] + mapView.side / 2 / fit.scale, fit.center[1] + mapView.inset / 2 / fit.scale];
  mapZoom = Math.max(.5, Math.min(32, fit.scale / mapView.fitScale));
  queueMapDraw();
}

function drawSelectedSegments() {
  const group = provinceGroups.get(visits[selected]?.province.code);
  const paths = group?.indices.flatMap(index => {
    const first = visits[index].firstPoint;
    const next = visits[index + 1]?.firstPoint;
    const last = next === undefined ? routeVisits.length - 1 : next - (plan.demo ? 0 : 1);
    const segment = shape.slice(shapeIndex(first), shapeIndex(last) + 1);
    return segment.length > 1 ? [svg('path', {class: 'rh-selected-line', d: line(segment)})] : [];
  }) ?? [];
  byId('route-selected').replaceChildren(...paths);
}

function drawMarkers() {
  const groups = [...provinceGroups.values()];
  const markers = groups.flatMap((group, index) => {
    const current = group.province.code === visits[selected]?.province.code;
    if (!current && index !== 0) return [];
    const visit = visits[current ? selected : group.indices[0]];
    const point = points[visit.firstPoint];
    if (!point) return [];
    const [x, y] = point;
    const marker = svg('circle', {
      cx: x, cy: y, r: current ? 6 : 4, class: 'rh-marker',
      'data-current': current, 'data-weather': condition(visit.highlight.forecast).kind,
    });
    const text = visit.firstPoint === 0 ? trip.origin.split(',')[0] : visit.province.name + ' il sınırı';
    // Keep the name clear of the weather pins drawn on the road; try the other side when one covers it.
    labelMeasure.font = '600 13px ' + getComputedStyle(geo).fontFamily;
    const half = labelMeasure.measureText(text).width / 2 + 3;
    const pins = [...byId('weather-markers').querySelectorAll('circle')].map(pin =>
      labelBox(Number(pin.getAttribute('cx')), Number(pin.getAttribute('cy')), 13, 13));
    const offsets = index % 2 ? [-13, 20] : [20, -13];
    const dy = offsets.find(offset => !pins.some(pin => overlaps(labelBox(x, y + offset - 4, half, 8), pin))) ?? offsets[0];
    const label = svg('text', {x, y: y + dy, class: 'rh-waypoint-label', 'text-anchor': 'middle'}, text);
    return current ? [marker, label] : [marker];
  });
  if (shape.length > 1) {
    const [x, y] = shape.at(-1);
    markers.push(svg('circle', {cx: x, cy: y, r: 5, class: 'rh-marker', 'data-current': 'true'}));
    markers.push(svg('text', {x, y: y + 19, class: 'rh-waypoint-label', 'text-anchor': 'middle'}, trip.destination.split(',')[0]));
  }
  byId('route-labels').replaceChildren(...markers);
  drawWeatherChips();
  drawProvinceLabels();
}

// One chip per province beside the road: the forecast for the hour you pass through it.
function drawWeatherChips() {
  const layer = byId('weather-chips');
  if (!plan || !mapView) {
    layer.replaceChildren();
    return;
  }
  const {width, height} = mapView;
  const bottom = height - (mapView.inset ?? 0) - 8;
  const occupied = [];
  for (let index = 1; index < shape.length; index++) {
    const [x, y] = shape[index];
    const [previousX, previousY] = shape[index - 1];
    occupied.push({left: Math.min(x, previousX) - 5, right: Math.max(x, previousX) + 5,
      top: Math.min(y, previousY) - 5, bottom: Math.max(y, previousY) + 5});
  }
  for (const dot of geo.querySelectorAll('#rh-route-labels circle, #rh-weather-markers circle')) {
    const radius = Number(dot.getAttribute('r')) + 4;
    occupied.push(labelBox(Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy')), radius, radius));
  }
  labelMeasure.font = '700 12px ' + getComputedStyle(geo).fontFamily;
  for (const marker of byId('route-labels').querySelectorAll('text')) {
    occupied.push(labelBox(Number(marker.getAttribute('x')), Number(marker.getAttribute('y')) - 4,
      labelMeasure.measureText(marker.textContent).width / 2 + 4, 9));
  }
  labelMeasure.font = '600 12px ' + getComputedStyle(geo).fontFamily;
  const chips = [];
  for (const group of provinceGroups.values()) {
    const visitIndex = group.indices.reduce((best, index) =>
      (visits[index].drivingSeconds ?? 0) > (visits[best].drivingSeconds ?? 0) ? index : best);
    const {forecast, at} = visits[group.highlightIndex].highlight;
    const weather = condition(forecast);
    if (weather.priority < 0) continue;
    const first = visits[visitIndex].firstPoint;
    const next = visits[visitIndex + 1]?.firstPoint ?? plan.route.length;
    const from = shapeIndex(first);
    const to = shapeIndex(Math.max(first, next - 1));
    const middle = (shapeDistances[from] + shapeDistances[to]) / 2;
    let anchor = from;
    while (anchor < to && shapeDistances[anchor] < middle) anchor++;
    const [x, y] = shape[anchor] ?? [];
    if (!(x > 0 && x < width && y > 0 && y < bottom)) continue;
    const stretch = band(forecast);
    const alert = !['CLEAR', 'CLOUDY', 'none'].includes(stretch.key);
    const label = (alert ? stretch.label + ' ' : '') + temperature(forecast);
    const chipWidth = Math.ceil(labelMeasure.measureText(label).width) + 34;
    const chipHeight = 24;
    const place = [[14, -chipHeight / 2], [-14 - chipWidth, -chipHeight / 2], [-chipWidth / 2, -chipHeight - 12],
      [-chipWidth / 2, 12], [14, -chipHeight - 6], [-14 - chipWidth, -chipHeight - 6], [14, 6], [-14 - chipWidth, 6]]
      .map(([dx, dy]) => ({left: x + dx, top: y + dy, right: x + dx + chipWidth, bottom: y + dy + chipHeight}))
      .find(box => box.left > 6 && box.right < width - 6 && box.top > 6 && box.bottom < bottom
        && !occupied.some(other => overlaps(box, other)));
    if (!place) continue;
    occupied.push({left: place.left - 3, right: place.right + 3, top: place.top - 3, bottom: place.bottom + 3});
    const chip = svg('g', {class: 'rh-weather-chip', 'data-alert': alert,
      'data-current': group.province.code === visits[selected]?.province.code});
    if (stretch.key !== 'none' && stretch.key !== 'CLOUDY') chip.style.setProperty('--chip', stretch.color);
    const title = svg('title', {}, group.province.name + ' · ' + weatherText(forecast, weather.label) + ' · ' + label);
    const centerX = Math.max(place.left, Math.min(place.right, x));
    const centerY = Math.max(place.top, Math.min(place.bottom, y));
    chip.append(title,
      svg('path', {class: 'rh-chip-stem', d: 'M' + x + ' ' + y + 'L' + centerX + ' ' + centerY}),
      svg('circle', {class: 'rh-chip-dot', cx: x, cy: y, r: alert ? 5 : 3.5, fill: stretch.key === 'none' ? 'currentColor' : stretch.color}),
      svg('rect', {x: place.left, y: place.top, width: chipWidth, height: chipHeight, rx: chipHeight / 2}));
    if (weather.icon) {
      const symbol = svg('svg', {x: place.left + 7, y: place.top + 4, width: 16, height: 16, viewBox: '0 0 24 24',
        class: 'rh-icon', color: tint(forecast)});
      const name = weatherIcon(forecast, at, visitLongitude(visits[group.highlightIndex]));
      symbol.append(svg('use', {href: './icons.svg?v=gece16#' + name, width: 24, height: 24}));
      chip.append(symbol);
    }
    chip.append(svg('text', {x: place.left + 27, y: place.top + chipHeight / 2}, label));
    chip.addEventListener('click', () => openVisit(group.highlightIndex));
    chips.push(chip);
  }
  layer.replaceChildren(...chips);
}

function shapeIndex(point) {
  return plan.route[point].geometryIndex ?? point;
}

function drawTraveler() {
  const [from, to, progress] = travelerPosition;
  let left = shapeIndex(from);
  let right = shapeIndex(to);
  const distance = shapeDistances[left] + (shapeDistances[right] - shapeDistances[left]) * progress;
  while (left + 1 < right) {
    const middle = (left + right) >> 1;
    if (shapeDistances[middle] <= distance) left = middle;
    else right = middle;
  }
  const [x1, y1] = shape[left];
  const [x2, y2] = shape[right];
  const span = shapeDistances[right] - shapeDistances[left];
  const ratio = span > 0 ? (distance - shapeDistances[left]) / span : 0;
  traveler.setAttribute('transform', 'translate(' + (x1 + (x2 - x1) * ratio) + ' ' + (y1 + (y2 - y1) * ratio) + ')');
}

function stopPlayback() {
  cancelAnimationFrame(frame);
  frame = 0;
  byId('play-label').textContent = 'Rotayı oynat';
  byId('play-icon').replaceChildren(icon('play'));
}

function resetPlayback() {
  stopPlayback();
  travelerPosition = null;
  traveler.setAttribute('visibility', 'hidden');
  byId('play-time').textContent = ribbon?.range ? 'Sıcaklık ' + ribbon.range : '';
  delete byId('play-time').dataset.playing;
  markRibbonPlayhead(null);
}

function playRoute() {
  if (frame) {
    stopPlayback();
    return;
  }
  if (!plan || pending || points.length < 2) return;
  const schedule = plan.route.flatMap((point, index) => {
    const at = Date.parse(point.arrivalAt);
    const departure = Date.parse(point.departureAt);
    return departure > at ? [{index, at}, {index, at: departure}] : [{index, at}];
  });
  const first = schedule[0].at;
  const duration = schedule.at(-1).at - first;
  const started = performance.now();
  selectVisit(0);
  byId('play-label').textContent = 'Durdur';
  byId('play-icon').replaceChildren(icon('stop'));
  traveler.setAttribute('visibility', 'visible');
  let segment = 0;

  function tick(now) {
    const progress = reducedMotion.matches ? 1 : Math.min((now - started) / 7000, 1);
    const at = first + progress * duration;
    while (segment < schedule.length - 2 && schedule[segment + 1].at <= at) segment++;
    const before = schedule[segment];
    const after = schedule[segment + 1];
    const fraction = after.at > before.at ? (at - before.at) / (after.at - before.at) : 1;
    travelerPosition = [before.index, after.index, fraction];
    drawTraveler();
    const visitIndex = routeVisits[at >= after.at ? after.index : before.index];
    if (visitIndex !== selected) selectVisit(visitIndex);
    byId('play-time').textContent = time(at) + ' · ' + visits[visitIndex].province.name;
    byId('play-time').dataset.playing = 'true';
    markRibbonPlayhead(progress);
    if (progress < 1) frame = requestAnimationFrame(tick);
    else resetPlayback();
  }
  frame = requestAnimationFrame(tick);
}

byId('add').addEventListener('click', () => {
  openEditor();
  waypoints.add(30);
});
updateDepartureFields();
setInterval(() => {
  if (!entry.hidden && !pending) updateDepartureFields();
}, 1000);
window.addEventListener('pageshow', () => {
  if (!entry.hidden && !pending) updateDepartureFields();
});
for (const field of [departureDate, departureTime]) {
  field.addEventListener('input', () => {
    followCurrentDeparture = false;
    updateDepartureFields();
    if (byId('entry-status').textContent === pastDepartureMessage) status('');
  });
  field.addEventListener('invalid', () => {
    if (field.validity.rangeUnderflow) status(pastDepartureMessage, true);
  });
}

function tripInput(routeId = trip.routeId) {
  return {origin: trip.origin, destination: trip.destination,
    departureAt: departureAt(trip.date, trip.time), stops, routeId};
}

function loadTrip(snapshot, message = '') {
  if (!results.hidden) {
    pending?.abort();
    pending = null;
    resetPlayback();
    results.hidden = true;
    entry.hidden = false;
    showCompactDetail = false;
    placeWeatherDetail();
    setBusy(false);
  }
  trip = {origin: snapshot.origin, destination: snapshot.destination, date: snapshot.date, time: snapshot.time, routeId: snapshot.routeId};
  stops = snapshot.stops.map(stop => ({...stop}));
  byId('origin').value = trip.origin;
  byId('destination').value = trip.destination;
  departureDate.value = trip.date;
  departureTime.value = trip.time;
  followCurrentDeparture = departureHasPassed(trip.date, trip.time);
  updateDepartureFields();
  status(followCurrentDeparture ? 'Önceki çıkış saati geçti. Çıkış saati güncellendi.' : message);
  waypoints.set(stops);
  renderStops();
}

const waypoints = setupWaypointEditor(byId('waypoints'), byId('via'), byId('entry-add'));
const extras = setupTripExtras({
  byId, time, turkeyDate, condition, band,
  snapshot: () => plan && !pending ? {...trip, stops, input: tripInput(), visits} : null,
  loadTrip,
  useTime: (date, time) => {
    if (departureHasPassed(date, time)) {
      status(pastDepartureMessage, true);
      return;
    }
    followCurrentDeparture = false;
    trip = {...trip, date, time};
    departureDate.value = date;
    departureTime.value = time;
    refreshPlan();
  },
});
setupPlaceSuggestions(byId('origin'), byId('origin-options'));
setupPlaceSuggestions(byId('destination'), byId('destination-options'));
byId('swap').addEventListener('click', () => {
  const origin = byId('origin');
  const destination = byId('destination');
  [origin.value, destination.value] = [destination.value, origin.value];
  status('');
  (origin.value ? destination : origin).focus();
});
byId('map-size').addEventListener('click', event => {
  const expanded = event.currentTarget.getAttribute('aria-expanded') === 'false';
  event.currentTarget.setAttribute('aria-expanded', String(expanded));
  event.currentTarget.setAttribute('aria-label', expanded ? 'Haritayı küçült' : 'Haritayı büyüt');
  event.currentTarget.replaceChildren(icon(expanded ? 'collapse' : 'expand'));
  byId('map').dataset.expanded = String(expanded);
  queueMapDraw();
});

byId('fill-example').addEventListener('click', () => {
  byId('origin').value = 'Ankara';
  byId('destination').value = 'İstanbul';
  waypoints.set([]);
  status('');
  byId('submit').focus();
});

byId('form').addEventListener('submit', event => {
  event.preventDefault();
  updateDepartureFields();
  if (departureHasPassed(departureDate.value, departureTime.value)) {
    status(pastDepartureMessage, true);
    (departureDate.validity.rangeUnderflow ? departureDate : departureTime).focus();
    return;
  }
  const origin = byId('origin').value.trim();
  const destination = byId('destination').value.trim();
  if (!origin || !destination) {
    status('Başlangıç ve varış yerini gir.', true);
    byId(origin ? 'destination' : 'origin').focus();
    return;
  }
  const enteredStops = waypoints.read();
  if (enteredStops.some(stop => !stop.location || !Number.isInteger(stop.minutes))) {
    status('Her ara nokta için bir yer ve gerekiyorsa mola süresi gir.', true);
    return;
  }
  const sameRoute = trip?.origin === origin && trip.destination === destination
    && JSON.stringify(stops) === JSON.stringify(enteredStops);
  stops = enteredStops;
  trip = {origin, destination, date: departureDate.value, time: departureTime.value,
    routeId: sameRoute ? trip.routeId : null};
  refreshPlan();
});

function openEditor() {
  pending?.abort();
  pending = null;
  resetPlayback();
  results.hidden = true;
  entry.hidden = false;
  showCompactDetail = false;
  placeWeatherDetail();
  const expired = departureHasPassed(departureDate.value, departureTime.value);
  if (expired) followCurrentDeparture = true;
  updateDepartureFields();
  status(expired ? 'Önceki çıkış saati geçti. Çıkış saati güncellendi.' : '');
  setBusy(false);
  closeRouteOptions();
  byId('entry-route-reset').hidden = true;
  waypoints.set(stops);
  byId('origin').focus();
}

byId('edit').addEventListener('click', openEditor);
byId('detail-edit').addEventListener('click', openEditor);
byId('route-choices').addEventListener('click', openRouteOptions);
byId('undo-hide').addEventListener('click', () => restoreCity(lastHidden));
byId('detail-close').addEventListener('click', () => {
  detailClosed = true;
  showCompactDetail = false;
  placeWeatherDetail();
  (cityButtons.find(button => button.dataset.province === visits[selected]?.province.code)
    ?? byId('route-title')).focus();
});
byId('show-segment').addEventListener('click', () => {
  focusSelectedMap();
  byId('map').focus({preventScroll: true});
  // On a phone the map is pinned behind the sheet; bring the page back to it.
  if (wideLayout.matches) byId('map').scrollIntoView({block: 'nearest'});
  else window.scrollTo({top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth'});
});
byId('zoom-in').addEventListener('click', () => zoomMap(2));
byId('zoom-out').addEventListener('click', () => zoomMap(.5));
byId('road-layer').addEventListener('click', event => {
  roadLayer = !roadLayer;
  event.currentTarget.setAttribute('aria-pressed', String(roadLayer));
  byId('map').dataset.road = String(roadLayer);
  byId('tile-credit').hidden = !roadLayer;
  drawMap();
});
byId('map-fit').addEventListener('click', () => {
  mapCenter = null;
  mapZoom = 1;
  queueMapDraw();
});
byId('map').addEventListener('keydown', event => {
  if (event.target !== event.currentTarget || !mapView) return;
  const offsets = {ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60]};
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  const [x, y] = mapCenter ?? [mapView.centerX, mapView.centerY];
  mapCenter = [x + offset[0] / mapView.scale, y + offset[1] / mapView.scale];
  queueMapDraw();
});
geo.addEventListener('pointerdown', event => {
  if (!mapView || event.button !== 0 || event.target.closest?.('.rh-weather-chip')) return;
  geo.setPointerCapture(event.pointerId);
  mapDrag = {id: event.pointerId, x: event.clientX, y: event.clientY, view: mapView};
  geo.classList.add('rh-dragging');
});
geo.addEventListener('pointermove', event => {
  if (mapDrag?.id !== event.pointerId) return;
  const {x, y, view} = mapDrag;
  mapCenter = [view.centerX - (event.clientX - x) / view.scale, view.centerY - (event.clientY - y) / view.scale];
  queueMapDraw();
});
geo.addEventListener('lostpointercapture', () => {
  mapDrag = null;
  geo.classList.remove('rh-dragging');
});
byId('retry').addEventListener('click', () => {
  if (resetRouteOnRetry) trip.routeId = null;
  refreshPlan();
});
byId('entry-route-reset').addEventListener('click', () => {
  trip.routeId = null;
  byId('form').requestSubmit();
});
byId('play').addEventListener('click', playRoute);
prepareMapVectors();
document.fonts.ready.then(drawProvinceLabels);
new ResizeObserver(drawMap).observe(geo);
new ResizeObserver(queueMapDraw).observe(byId('dock'));
