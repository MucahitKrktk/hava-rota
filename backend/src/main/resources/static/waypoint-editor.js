import {setupPlaceSuggestions} from './place-suggestions.js';

export function setupWaypointEditor(container, viaButton, stopButton) {
  const limit = 10;
  let serial = 0;
  let rows = [];

  function button(label, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'rh-button rh-secondary';
    element.textContent = label;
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
      const place = document.createElement('div');
      place.className = 'rh-place';
      const location = document.createElement('input');
      location.type = 'text';
      location.required = true;
      location.maxLength = 160;
      location.autocomplete = 'off';
      location.placeholder = 'İl veya ilçe adı';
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

      const kind = document.createElement('select');
      kind.setAttribute('aria-label', number + '. noktanın türü');
      kind.append(new Option('Üzerinden geç', 'via'), new Option('Mola', 'stop'));
      kind.value = duration === 0 ? 'via' : 'stop';
      const minutes = document.createElement('input');
      minutes.type = 'number';
      minutes.min = '1';
      minutes.max = '1440';
      minutes.required = true;
      minutes.value = duration > 0 ? duration : 30;
      minutes.setAttribute('aria-label', number + '. mola süresi, dakika');
      const durationLabel = document.createElement('label');
      durationLabel.append(minutes, ' dk');
      function updateKind() {
        durationLabel.hidden = kind.value === 'via';
        minutes.disabled = durationLabel.hidden;
      }
      kind.addEventListener('change', updateKind);
      updateKind();

      const controls = document.createElement('div');
      controls.className = 'rh-waypoint-controls';
      const move = offset => {
        const entries = read();
        [entries[index], entries[index + offset]] = [entries[index + offset], entries[index]];
        render(entries, index + offset);
      };
      if (index > 0) controls.append(button('Yukarı', () => move(-1)));
      if (index + 1 < values.length) controls.append(button('Aşağı', () => move(1)));
      controls.append(button('Kaldır', () => {
        const entries = read().filter((_, position) => position !== index);
        render(entries, Math.min(index, entries.length - 1));
        if (!entries.length) viaButton.focus();
      }));
      row.append(place, kind, durationLabel, controls);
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
