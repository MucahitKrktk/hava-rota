import {setupPlaceSuggestions} from './place-suggestions.js';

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

export function setupWaypointEditor(container, viaButton, stopButton) {
  const limit = 10;
  let serial = 0;
  let rows = [];

  function iconButton(name, label, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.setAttribute('aria-label', label);
    element.append(icon(name));
    element.addEventListener('click', action);
    return element;
  }

  function read() {
    return rows.map(({location, minutes, kind}) => ({
      location: location.value.trim(), minutes: kind.value === 'via' ? 0 : minutes.valueAsNumber,
    }));
  }

  function render(values, focusIndex) {
    rows = values.map(({location: name, minutes: duration}, index) => {
      const row = document.createElement('div');
      row.className = 'rh-waypoint';
      const number = index + 1;

      const remove = iconButton('minus-circle', number + '. ara noktayı kaldır', () => {
        const entries = read().filter((_, position) => position !== index);
        render(entries, Math.min(index, entries.length - 1));
        if (!entries.length) viaButton.focus();
      }, 'rh-waypoint-remove');

      const place = document.createElement('div');
      place.className = 'rh-place';
      const location = document.createElement('input');
      location.type = 'text';
      location.required = true;
      location.maxLength = 160;
      location.autocomplete = 'off';
      location.placeholder = number + '. ara nokta';
      location.value = name;
      location.setAttribute('aria-label', number + '. ara nokta');
      location.setAttribute('role', 'combobox');
      location.setAttribute('aria-autocomplete', 'list');
      location.setAttribute('aria-expanded', 'false');
      const list = document.createElement('ul');
      list.id = 'rh-waypoint-options-' + serial++;
      list.className = 'rh-place-options';
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', number + '. ara nokta önerileri');
      list.hidden = true;
      location.setAttribute('aria-controls', list.id);
      place.append(location, list);
      setupPlaceSuggestions(location, list);

      const extras = document.createElement('div');
      extras.className = 'rh-waypoint-extras';
      const kind = document.createElement('select');
      kind.setAttribute('aria-label', number + '. noktanın türü');
      kind.append(new Option('Geçiş', 'via'), new Option('Mola', 'stop'));
      kind.value = duration === 0 ? 'via' : 'stop';
      const minutes = document.createElement('input');
      minutes.type = 'number';
      minutes.min = '1';
      minutes.max = '1440';
      minutes.required = true;
      minutes.inputMode = 'numeric';
      minutes.value = duration > 0 ? duration : 30;
      minutes.setAttribute('aria-label', number + '. mola süresi, dakika');
      const durationLabel = document.createElement('label');
      durationLabel.append(minutes, 'dk');
      function updateKind() {
        durationLabel.hidden = kind.value === 'via';
        minutes.disabled = durationLabel.hidden;
      }
      kind.addEventListener('change', updateKind);
      updateKind();
      extras.append(kind, durationLabel);

      const move = document.createElement('div');
      move.className = 'rh-waypoint-move';
      const swap = offset => {
        const entries = read();
        [entries[index], entries[index + offset]] = [entries[index + offset], entries[index]];
        render(entries, index + offset);
      };
      const up = iconButton('chevron-up', number + '. noktayı yukarı taşı', () => swap(-1));
      const down = iconButton('chevron-down', number + '. noktayı aşağı taşı', () => swap(1));
      up.disabled = index === 0;
      down.disabled = index + 1 >= values.length;
      move.append(up, down);

      row.append(remove, place, extras, move);
      return {row, location, kind, minutes};
    });
    container.replaceChildren(...rows.map(({row}) => row));
    viaButton.disabled = stopButton.disabled = rows.length >= limit;
    rows[focusIndex]?.location.focus();
  }

  function add(minutes) {
    if (rows.length >= limit) return;
    render([...read(), {location: '', minutes}], rows.length);
  }

  viaButton.addEventListener('click', () => add(0));
  stopButton.addEventListener('click', () => add(30));
  return {add, read, set: render};
}
