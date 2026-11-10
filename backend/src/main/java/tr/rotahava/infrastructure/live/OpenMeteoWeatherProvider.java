package tr.rotahava.infrastructure.live;

import java.net.URI;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tr.rotahava.application.ProviderUnavailable;
import tr.rotahava.application.WeatherProvider;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Forecast.Condition;
import tr.rotahava.domain.Route.Coordinate;

final class OpenMeteoWeatherProvider implements WeatherProvider {
    private static final int BATCH_SIZE = 30;
    private static final List<String> CORE_FIELDS = List.of("weather_code", "temperature_2m", "precipitation_probability");
    private static final List<String> DETAIL_FIELDS = List.of("precipitation", "snowfall", "wind_gusts_10m", "visibility");
    private static final String HOURLY_FIELDS = String.join(",", CORE_FIELDS) + "," + String.join(",", DETAIL_FIELDS);
    private final LiveHttp http;
    private final String forecastUrl;

    OpenMeteoWeatherProvider(LiveHttp http, String forecastUrl) {
        this.http = http;
        this.forecastUrl = forecastUrl;
    }

    @Override
    public Map<Query, Forecast> forecast(Set<Query> queries) {
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        LocalDate horizon = today.plusDays(6);
        var locations = new LinkedHashMap<Coordinate, List<Query>>();
        for (Query query : queries) {
            LocalDate date = date(query.at());
            if (!date.isBefore(today) && !date.isAfter(horizon)) {
                locations.computeIfAbsent(query.coordinate(), ignored -> new ArrayList<>()).add(query);
            }
        }
        List<Coordinate> coordinates = List.copyOf(locations.keySet());
        var forecasts = new HashMap<Query, Forecast>();
        for (int offset = 0; offset < coordinates.size(); offset += BATCH_SIZE) {
            List<Coordinate> batch = coordinates.subList(offset, Math.min(offset + BATCH_SIZE, coordinates.size()));
            LocalDate start = horizon;
            LocalDate end = today;
            for (Coordinate coordinate : batch) {
                for (Query query : locations.get(coordinate)) {
                    LocalDate day = date(query.at());
                    if (day.isBefore(start)) start = day;
                    if (day.isAfter(end)) end = day;
                }
            }
            JsonNode result = http.get(url(batch, start, end), "Hava tahmini servisi");
            if (result.isArray() ? result.size() != batch.size() : batch.size() != 1 || !result.has("hourly")) {
                throw incompleteForecast();
            }
            for (int i = 0; i < batch.size(); i++) {
                JsonNode hourly = (result.isArray() ? result.get(i) : result).path("hourly");
                validateHourly(hourly);
                for (Query query : locations.get(batch.get(i))) {
                    Forecast forecast = at(hourly, query.at().truncatedTo(ChronoUnit.HOURS).getEpochSecond());
                    if (forecast != null) forecasts.put(query, forecast);
                }
            }
        }
        return forecasts;
    }

    private URI url(List<Coordinate> batch, LocalDate start, LocalDate end) {
        String latitudes = batch.stream().map(c -> decimal(c.latitude())).collect(Collectors.joining(","));
        String longitudes = batch.stream().map(c -> decimal(c.longitude())).collect(Collectors.joining(","));
        return URI.create(forecastUrl + "?latitude=" + latitudes + "&longitude=" + longitudes
                + "&hourly=" + HOURLY_FIELDS + "&timezone=GMT&timeformat=unixtime&wind_speed_unit=kmh"
                + "&start_date=" + start + "&end_date=" + end);
    }

    private static void validateHourly(JsonNode hourly) {
        JsonNode times = hourly.path("time");
        if (!times.isArray() || times.isEmpty()) throw incompleteForecast();
        long expected = times.get(0).asLong();
        for (JsonNode time : times) {
            if (!time.isIntegralNumber() || time.asLong() != expected) throw incompleteForecast();
            expected += 3600;
        }
        for (String field : CORE_FIELDS) {
            JsonNode values = hourly.path(field);
            if (!values.isArray() || values.size() != times.size()) throw incompleteForecast();
        }
        for (String field : DETAIL_FIELDS) {
            JsonNode values = hourly.path(field);
            if (!values.isMissingNode() && (!values.isArray() || values.size() != times.size())) throw incompleteForecast();
        }
    }

    private static ProviderUnavailable incompleteForecast() {
        return new ProviderUnavailable("Hava tahmini servisi eksik veri döndürdü. Tekrar dene.");
    }

    static Forecast at(JsonNode hourly, long epochHour) {
        JsonNode times = hourly.path("time");
        if (times.isEmpty()) return null;
        long index = (epochHour - times.get(0).asLong()) / 3600;
        if (index < 0 || index >= times.size() || times.get((int) index).asLong() != epochHour) return null;
        JsonNode code = hourly.path("weather_code").path((int) index);
        JsonNode temperature = hourly.path("temperature_2m").path((int) index);
        JsonNode probability = hourly.path("precipitation_probability").path((int) index);
        if (!code.isNumber()) return null;
        return new Forecast(condition(code.asInt()), temperature.isNumber() ? temperature.asDouble() : null,
                probability.isNumber() ? probability.asInt() : null, code.asInt(),
                measurement(hourly, "precipitation", (int) index), measurement(hourly, "snowfall", (int) index),
                measurement(hourly, "wind_gusts_10m", (int) index), measurement(hourly, "visibility", (int) index));
    }

    private static Double measurement(JsonNode hourly, String field, int index) {
        JsonNode value = hourly.path(field).path(index);
        return value.isNumber() && Double.isFinite(value.asDouble()) && value.asDouble() >= 0 ? value.asDouble() : null;
    }

    private static Condition condition(int code) {
        return switch (code) {
            case 0, 1 -> Condition.CLEAR;
            case 2, 3 -> Condition.CLOUDY;
            case 45, 48 -> Condition.FOG;
            case 51, 53, 55, 61, 63, 65, 80, 81, 82 -> Condition.RAIN;
            case 56, 57, 66, 67 -> Condition.FREEZING_RAIN;
            case 71, 73, 75, 77, 85, 86 -> Condition.SNOW;
            case 95, 96, 97, 99 -> Condition.THUNDERSTORM;
            default -> Condition.UNAVAILABLE;
        };
    }

    private static LocalDate date(Instant time) {
        return LocalDate.ofInstant(time, ZoneOffset.UTC);
    }

    private static String decimal(double value) {
        return Double.toString(Math.round(value * 100_000) / 100_000.0);
    }
}
