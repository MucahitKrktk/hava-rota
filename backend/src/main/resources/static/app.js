import countries from './map-data.js';
import provinceMap from './province-map-data.js';
import provinceLabels from './province-label-data.js?v=il-adlari';
import {setupMapTiles} from './map-tiles.js';
import {weatherText, weatherSignals, signalStrength} from './route-weather.js?v=mavi-gri';
import {setupPlaceSuggestions} from './place-suggestions.js';
import {setupWaypointEditor} from './waypoint-editor.js';
import {setupTripExtras} from './trip-extras.js?v=cikis-saati';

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
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const compactLayout = matchMedia('(max-width: 650px)');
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
let sceneKind = null;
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
    departureDate.value = date;
    departureTime.value = time;
  }
  departureTime.min = departureDate.value === date ? time : '';
}

function time(value) {
  const date = new Date(value);
  const clock = timeFormatter.format(date);
  return turkeyDate(date) === trip?.date
    ? clock
    : clock + ' · ' + date.toLocaleDateString('tr-TR', {timeZone: turkeyTime, day: 'numeric', month: 'short'});
}

function condition(forecast) {
  return conditions[forecast?.condition] ?? conditions.UNAVAILABLE;
}

function temperature(forecast) {
  return Number.isFinite(forecast?.temperatureC) ? numberFormatter.format(forecast.temperatureC) + ' °C' : '—';
}

function status(message, error = false, retry = false) {
  if (!entry.hidden) {
    const element = byId('entry-status');
    element.textContent = message;
    element.dataset.error = String(error);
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
  byId('route-origin').textContent = trip.origin;
  byId('route-destination').textContent = trip.destination;
  byId('route-departure').textContent = time(plan.departureAt);
  byId('arrival').textContent = time(plan.arrivalAt);
  byId('count').textContent = provinces.length + ' il';
  const previous = provinceGroups.get(previousCode);
  const firstPrecipitation = provinces.find(group =>
    ['rain', 'snow'].includes(condition(visits[group.highlightIndex].highlight.forecast).kind)
  );
  selected = (previous ?? firstPrecipitation ?? provinces[0])?.highlightIndex ?? 0;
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
  byId('route-departure').textContent = '—';
  byId('weather').dataset.weather = 'unavailable';
  byId('scene-city').textContent = 'Rota havası';
  byId('scene-time').textContent = '—';
  byId('scene-temp').textContent = '—';
  byId('scene-icon').replaceChildren();
  byId('scene-label').textContent = 'Tahmin bekleniyor';
  byId('scene-note').textContent = '';
  byId('scene-signals').replaceChildren();
  renderWeatherMetrics(null);
  renderVisitDetails();
  renderParticles('unavailable');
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
    if (alternativeId) byId('route-title').focus();
    if (fromEntry) {
      entry.hidden = true;
      results.hidden = false;
      status('');
      drawMap();
      byId('route-title').focus();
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
    ? distanceLabel(visit.distanceMeters) + ' · yaklaşık ' + drivingLabel(visit.drivingSeconds)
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
    case 'FOG': return Number.isFinite(forecast.visibilityMeters) ? visibilityLabel(forecast.visibilityMeters) + ' görüş' : '';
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
    button.append(symbol, label, icon('arrow'));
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
    details.dataset.weather = weather.kind;
    const heading = span('rh-city-weather-main', '');
    if (weather.icon) heading.append(icon(weather.icon));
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
    const order = span('rh-city-order', String(index + 1).padStart(2, '0'));
    order.setAttribute('aria-hidden', 'true');
    const place = span('rh-city-place', '');
    place.append(span('rh-city-time', entryLabel + ' · ' + firstTime));
    const totalMeters = group.indices.reduce((sum, index) => sum + (visits[index].distanceMeters ?? 0), 0);
    const totalSeconds = group.indices.reduce((sum, index) => sum + (visits[index].drivingSeconds ?? 0), 0);
    const crossing = crossingLabel({distanceMeters: totalMeters, drivingSeconds: totalSeconds});
    const shortCrossing = totalMeters > 0 && totalMeters <= shortCrossingMaxMeters
      && !endpointProvinces.has(group.province.code) && !group.stopMinutes
      && group.indices.every(index => Number.isFinite(visits[index].distanceMeters));
    if (shortCrossing) place.append(span('rh-crossing-tag', 'Kısa sınır geçişi'));
    if (crossing) place.append(span('rh-city-time', crossing));
    if (group.indices.length > 1) place.append(span('rh-city-time', group.indices.length + ' geçiş'));
    if (group.stopMinutes) place.append(span('rh-stop-tag', group.stopMinutes + ' dk mola'));
    button.append(order, span('rh-city-name', group.province.name), place, details);
    button.addEventListener('click', () => openVisit(group.highlightIndex));
    button.setAttribute('aria-pressed', String(group.province.code === visits[selected]?.province.code));
    button.disabled = Boolean(pending);
    const item = document.createElement('li');
    const controls = document.createElement('div');
    controls.className = 'rh-city-row';
    const menu = document.createElement('details');
    const more = document.createElement('summary');
    more.textContent = '⋯';
    more.setAttribute('aria-label', group.province.name + ' kartı seçenekleri');
    const hide = action('Kartı gizle', () => hideCity(group.province.code));
    menu.append(more, hide);
    controls.append(button, menu);
    item.append(controls);
    return {item, button, shortCrossing};
  }).filter(Boolean);
  cityButtons = rows.map(row => row.button);
  byId('cities').replaceChildren(...rows.map(row => row.item));
  byId('short-crossing-note').hidden = !rows.some(row => row.shortCrossing);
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
  const button = cityButtons.find(button => button.dataset.province === visits[selected]?.province.code);
  const embedded = compactLayout.matches && showCompactDetail && button;
  const parent = embedded ? button.parentElement : byId('detail-home');
  if (weatherDetail.parentElement !== parent) parent.append(weatherDetail);
  weatherDetail.hidden = detailClosed || (compactLayout.matches && !showCompactDetail);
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
    : group.province.name + ' · ' + group.indices.length + ' geçiş';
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
  byId('scene-city').textContent = visit.province.name;
  byId('scene-time').textContent = time(at);
  byId('scene-temp').textContent = temperature(forecast);
  byId('scene-icon').replaceChildren(...(weather.icon ? [icon(weather.icon)] : []));
  byId('scene-label').textContent = weatherText(forecast, weather.label);
  const passageLabel = visit.firstPoint === 0 ? 'Seçilen çıkış' : 'Tahmini il girişi';
  byId('scene-note').textContent = weather.kind === 'unavailable' ? 'Bu nokta için tahmin yok.'
    : at === visit.from ? 'Yol üzerindeki tahmin' : passageLabel + ' ' + time(visit.from);
  byId('scene-signals').replaceChildren(...weatherSignals(forecast).filter(signal => signal.key !== forecast.condition).map(signalPill));
  renderWeatherMetrics(forecast);
  cityButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.province === visit.province.code)));
  renderVisitDetails(provinceGroups.get(visit.province.code));
  placeWeatherDetail();
  renderParticles(weather.kind);
  drawSelectedSegments();
  drawMarkers();
}

function renderParticles(kind) {
  if (kind === sceneKind) return;
  sceneKind = kind;
  const particles = [];
  if (kind === 'rain' || kind === 'snow') {
    const rain = kind === 'rain';
    for (let index = 0; index < (rain ? 35 : 28); index++) {
      const particle = span('rh-particle', '');
      const duration = (rain ? 2.3 : 3.6) + (index % 4) * .25;
      particle.style.setProperty('--x', (9 + (index * 37) % 102) + '%');
      particle.style.setProperty('--y', (-20 + (index * 23) % 103) + '%');
      particle.style.setProperty('--size', (2 + index % 4) + 'px');
      particle.style.setProperty('--duration', duration + 's');
      particle.style.setProperty('--delay', (-.17 * (index % 11)) + 's');
      particles.push(particle);
    }
  }
  byId('sky').replaceChildren(...particles);
}

function svg(tag, attributes, label) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (label) element.textContent = label;
  return element;
}

function icon(name) {
  const element = svg('svg', {class: 'rh-icon', 'aria-hidden': 'true', focusable: 'false'});
  element.append(svg('use', {href: './icons.svg#' + name}));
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

function drawEntryMap() {
  const project = ([lon, lat]) => [23 + (lon - 25.6) * 24.2, 24 + (42.1 - lat) * 25];
  byId('entry-outline').append(svg('path', {
    d: provinceMap.land.map(ring => line(ring.map(project)) + 'Z').join(' '),
  }));
  byId('entry-boundaries').setAttribute('d', provinceMap.borders.map(border => line(border.map(project))).join(' '));
}

function fitView(road, width, height, minSpan = .018) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const coordinate of road) {
    const [x, y] = mercator(coordinate);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return {
    center: road.length ? [(minX + maxX) / 2, (minY + maxY) / 2] : mercator([34.8, 39.1]),
    scale: Math.min(width / Math.max(minSpan, (maxX - minX) * 1.33),
      height / Math.max(minSpan, (maxY - minY) * 1.8)),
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
  const fit = fitView(road, width, height);
  const [centerX, centerY] = mapCenter ?? fit.center;
  const scale = fit.scale * mapZoom;
  mapView = {width, height, centerX, centerY, scale, fitScale: fit.scale};
  const transform = 'translate(' + (width / 2 - centerX * scale) + ' ' + (height / 2 - centerY * scale)
    + ') scale(' + scale / mapVectorScale + ')';
  byId('borders').setAttribute('transform', transform);
  byId('province-overlay').setAttribute('transform', transform);
  if (plan && roadLayer) mapTiles.draw(mapView);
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
  if (!plan || !mapView) {
    layer.replaceChildren();
    return;
  }
  const {left, top, width, height} = geo.getBoundingClientRect();
  const viewport = {left: 0, top: 0, right: width, bottom: height};
  const occupied = [];
  for (const control of geo.parentElement.querySelectorAll('.rh-map-meta button, .rh-map-tools, .rh-map-credit')) {
    const rect = control.getBoundingClientRect();
    if (rect.width && rect.height) {
      occupied.push({left: rect.left - left, right: rect.right - left, top: rect.top - top, bottom: rect.bottom - top});
    }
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
  const legend = new Map();
  function add(signal, segment) {
    if (!signal) return;
    if (!paths.has(signal.key)) paths.set(signal.key, {signal, lines: []});
    paths.get(signal.key).lines.push(line(segment));
    legend.set(signal.key, signal);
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
    class: 'rh-weather-line', 'data-signal': signal.key, stroke: signal.color, d: lines.join(' '),
  })));
  const markers = [];
  const positions = [];
  const {width, height} = mapView;
  for (const {signal, pointIndex} of weatherEvents) {
    const [x, y] = points[pointIndex];
    const top = y - 18;
    if (x < 17 || x > width - 17 || top < 53 || top > height - 70) continue;
    if (positions.some(([otherX, otherY]) => Math.hypot(x - otherX, top - otherY) < 34)) continue;
    positions.push([x, top]);
    const marker = svg('g', {class: 'rh-weather-marker', 'aria-hidden': 'true', color: signal.color});
    marker.append(svg('path', {d: 'M' + x + ' ' + y + 'V' + top}),
      svg('circle', {cx: x, cy: top, r: 11}));
    const symbol = svg('svg', {x: x - 7.5, y: top - 7.5, width: 15, height: 15,
      viewBox: '0 0 24 24', class: 'rh-icon'});
    symbol.append(svg('use', {href: './icons.svg#' + signal.icon, width: 24, height: 24}));
    marker.append(symbol);
    markers.push(marker);
    legend.set(signal.key, signal);
  }
  byId('weather-markers').replaceChildren(...markers);
  byId('map-legend').hidden = !plan;
  const items = [...legend.values()].sort((a, b) => b.priority - a.priority).map(signal => {
    const item = document.createElement('li');
    item.append(signalPill(signal));
    return item;
  });
  if (!items.length && plan) {
    const item = document.createElement('li');
    item.textContent = weatherEvents.length ? 'Hava olayları için rota özetine bak.'
      : visits.some(visit => condition(visit.highlight.forecast).priority < 0)
        ? 'Bazı kesimlerin tahmini yok.' : 'Öne çıkan hava olayı yok.';
    items.push(item);
  }
  byId('map-weather-key').replaceChildren(...items);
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
  const fit = fitView(coordinates, mapView.width, mapView.height, .0006);
  mapCenter = fit.center;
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
    const label = svg('text', {
      x, y: y + (index % 2 ? -13 : 20), class: 'rh-waypoint-label', 'text-anchor': 'middle',
    }, visit.firstPoint === 0 ? trip.origin.split(',')[0] : visit.province.name + ' il sınırı');
    return current ? [marker, label] : [marker];
  });
  if (shape.length > 1) {
    const [x, y] = shape.at(-1);
    markers.push(svg('circle', {cx: x, cy: y, r: 5, class: 'rh-marker', 'data-current': 'true'}));
    markers.push(svg('text', {x, y: y + 19, class: 'rh-waypoint-label', 'text-anchor': 'middle'}, trip.destination.split(',')[0]));
  }
  byId('route-labels').replaceChildren(...markers);
  drawProvinceLabels();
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
  byId('play-time').textContent = '';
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
    byId('play-time').textContent = time(at);
    if (progress < 1) frame = requestAnimationFrame(tick);
    else stopPlayback();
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
  byId, time, turkeyDate, condition,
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
compactLayout.addEventListener('change', placeWeatherDetail);
byId('map-size').addEventListener('click', event => {
  const expanded = event.currentTarget.getAttribute('aria-expanded') === 'false';
  event.currentTarget.setAttribute('aria-expanded', String(expanded));
  event.currentTarget.textContent = expanded ? 'Küçült' : 'Büyüt';
  byId('map').dataset.expanded = String(expanded);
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
  byId('map').scrollIntoView({block: 'nearest'});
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
  if (event.target !== event.currentTarget || !mapView || !plan) return;
  const offsets = {ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60]};
  const offset = offsets[event.key];
  if (!offset) return;
  event.preventDefault();
  const [x, y] = mapCenter ?? [mapView.centerX, mapView.centerY];
  mapCenter = [x + offset[0] / mapView.scale, y + offset[1] / mapView.scale];
  queueMapDraw();
});
geo.addEventListener('pointerdown', event => {
  if (!plan || !mapView || event.button !== 0) return;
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
drawEntryMap();
prepareMapVectors();
document.fonts.ready.then(drawProvinceLabels);
new ResizeObserver(drawMap).observe(geo);
