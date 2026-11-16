const signals = {
  THUNDERSTORM: {label: 'Gök gürültülü sağanak', icon: 'storm', color: '#b18cff', priority: 8},
  FREEZING_RAIN: {label: 'Donan yağış', icon: 'freezing', color: '#8c92ff', priority: 7},
  ICE: {label: 'Buzlanma riski', icon: 'freezing', color: '#ff7aa8', priority: 6.5},
  SNOW: {label: 'Kar', icon: 'snow', color: '#9fe0ff', priority: 6},
  FOG: {label: 'Sis veya düşük görüş', icon: 'fog', color: '#dde4eb', priority: 5},
  RAIN: {label: 'Yağmur', icon: 'rain', color: '#5aa2ff', priority: 4},
  WIND: {label: 'Kuvvetli rüzgâr hamlesi', icon: 'wind', color: '#ff8f5e', priority: 3},
  COLD: {label: '0 °C altı', icon: 'cold', color: '#59d0c8', priority: 2},
};

const intensityLabels = {
  2: 'Parçalı bulutlu', 45: 'Sis', 48: 'Kırağı oluşturan sis',
  55: 'Yoğun çisenti', 65: 'Kuvvetli yağmur', 75: 'Yoğun kar yağışı',
  82: 'Kuvvetli sağanak', 86: 'Yoğun kar sağanağı',
  96: 'Dolu ile gök gürültülü sağanak', 99: 'Yoğun dolu ile gök gürültülü sağanak',
};

export function weatherText(forecast, fallback) {
  return intensityLabels[forecast?.weatherCode] ?? fallback;
}

export function weatherSignals(forecast) {
  if (!forecast || forecast.condition === 'UNAVAILABLE') return [];
  const kinds = new Set();
  if (signals[forecast.condition]) kinds.add(forecast.condition);
  if (Number.isFinite(forecast.visibilityMeters) && forecast.visibilityMeters < 1000) kinds.add('FOG');
  if (Number.isFinite(forecast.windGustKmh) && forecast.windGustKmh >= 50) kinds.add('WIND');
  if (Number.isFinite(forecast.temperatureC) && forecast.temperatureC < 0) kinds.add('COLD');
  // Wet road near freezing: rain, snow, drizzle or freezing fog at 1 °C or below can leave black ice.
  // A missing value is not a low one: null compares below any number in JavaScript.
  const wet = forecast.precipitationMm > 0 || forecast.snowfallCm > 0 || forecast.weatherCode === 48
    || ['RAIN', 'SNOW'].includes(forecast.condition)
    || (Number.isFinite(forecast.visibilityMeters) && forecast.visibilityMeters < 1000);
  if (Number.isFinite(forecast.temperatureC) && forecast.temperatureC <= 1 && wet && forecast.condition !== 'FREEZING_RAIN') {
    kinds.add('ICE');
  }
  return [...kinds].map(key => ({key, ...signals[key]})).sort((a, b) => b.priority - a.priority);
}

export function signalStrength(key, forecast) {
  switch (key) {
    case 'COLD': return -forecast.temperatureC;
    case 'ICE': return -forecast.temperatureC + (forecast.precipitationMm ?? 0);
    case 'WIND': return forecast.windGustKmh;
    case 'FOG': return Number.isFinite(forecast.visibilityMeters) ? -forecast.visibilityMeters : -Infinity;
    case 'SNOW': return forecast.snowfallCm ?? 0;
    case 'RAIN': return forecast.precipitationMm ?? 0;
    case 'THUNDERSTORM': return forecast.weatherCode === 99 ? 2 : forecast.weatherCode === 96 ? 1 : 0;
    default: return forecast.precipitationMm ?? 0;
  }
}
