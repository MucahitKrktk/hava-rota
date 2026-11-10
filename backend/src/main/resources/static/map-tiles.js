const world = 2 * Math.PI;
const tileSize = 256;

export function visibleTiles({width, height, centerX, centerY, scale}) {
  const z = Math.max(3, Math.min(13, Math.round(Math.log2(scale * world / tileSize))));
  const count = 2 ** z;
  const size = world * scale / count;
  const left = width / 2 + (-Math.PI - centerX) * scale;
  const top = height / 2 + (-Math.PI - centerY) * scale;
  const tiles = [];
  for (let x = Math.max(0, Math.floor(-left / size)); x < Math.min(count, Math.ceil((width - left) / size)); x++) {
    for (let y = Math.max(0, Math.floor(-top / size)); y < Math.min(count, Math.ceil((height - top) / size)); y++) {
      tiles.push({key: z + '/' + x + '/' + y, left: left + x * size, top: top + y * size, size});
    }
  }
  return tiles;
}

export function setupMapTiles(container, status, url = 'https://tile.openstreetmap.org/{tile}.png') {
  const images = new Map();

  function updateStatus() {
    status.hidden = ![...images.values()].some(image => image.dataset.failed);
  }

  return {
    draw(view) {
      const tiles = visibleTiles(view);
      const keys = new Set(tiles.map(tile => tile.key));
      for (const [key, image] of images) {
        if (keys.has(key)) continue;
        image.remove();
        images.delete(key);
      }
      for (const tile of tiles) {
        let image = images.get(tile.key);
        if (!image) {
          image = document.createElement('img');
          image.alt = '';
          image.draggable = false;
          image.decoding = 'async';
          image.referrerPolicy = 'strict-origin-when-cross-origin';
          image.addEventListener('error', () => {
            image.dataset.failed = 'true';
            updateStatus();
          });
          images.set(tile.key, image);
          image.src = url.replace('{tile}', tile.key);
          container.append(image);
        }
        image.style.left = tile.left + 'px';
        image.style.top = tile.top + 'px';
        image.style.width = image.style.height = (tile.size + 0.2) + 'px';
      }
      updateStatus();
    },
    clear() {
      images.clear();
      container.replaceChildren();
      updateStatus();
    },
  };
}
