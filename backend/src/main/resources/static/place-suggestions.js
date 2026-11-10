export function setupPlaceSuggestions(input, list) {
  let timer;
  let request;
  let options = [];
  let active = -1;

  function close() {
    clearTimeout(timer);
    request?.abort();
    list.hidden = true;
    options = [];
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    input.value = options[index].textContent;
    close();
    input.focus();
  }

  async function search() {
    close();
    const query = input.value.trim();
    if (query.length < 3) return;
    const controller = new AbortController();
    request = controller;
    timer = setTimeout(async () => {
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch('/api/v1/places?q=' + encodeURIComponent(query), {signal: controller.signal});
        const places = response.ok ? await response.json() : [];
        if (controller.signal.aborted || document.activeElement !== input || input.value.trim() !== query) return;
        options = places.map((name, index) => {
          const item = document.createElement('li');
          item.id = list.id + '-' + index;
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', 'false');
          item.textContent = name;
          item.addEventListener('mousedown', event => event.preventDefault());
          item.addEventListener('click', () => choose(index));
          return item;
        });
        list.replaceChildren(...options);
        list.hidden = options.length === 0;
        input.setAttribute('aria-expanded', String(!list.hidden));
      } catch {
        // Free text entry still works when suggestions are unavailable.
      } finally {
        clearTimeout(timeout);
      }
    }, 275);
  }

  input.addEventListener('input', event => {
    if (!event.isComposing) search();
  });
  input.addEventListener('compositionend', search);
  input.addEventListener('blur', close);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      close();
      return;
    }
    if (list.hidden) {
      if (event.key === 'ArrowDown') search();
      return;
    }
    if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(active);
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 && direction < 0 ? options.length - 1 : (active + direction + options.length) % options.length;
      options.forEach((item, index) => item.setAttribute('aria-selected', String(index === active)));
      input.setAttribute('aria-activedescendant', options[active].id);
      options[active].scrollIntoView({block: 'nearest'});
    }
  });
}
