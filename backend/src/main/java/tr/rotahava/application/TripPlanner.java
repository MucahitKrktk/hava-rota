package tr.rotahava.application;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import tr.rotahava.application.TripPlan.Passage;
import tr.rotahava.application.TripPlan.ProvinceVisit;
import tr.rotahava.application.TripPlan.WeatherReading;
import tr.rotahava.application.WeatherProvider.Query;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.TripRequest;

public final class TripPlanner {
    private final RoutingProvider routing;
    private final WeatherProvider weather;

    public TripPlanner(RoutingProvider routing, WeatherProvider weather) {
        this.routing = routing;
        this.weather = weather;
    }

    public TripPlan plan(TripRequest request) {
        Route route = routing.calculate(request);
        List<TimedPoint> timeline = schedule(route, request);
        return assemble(route, request.departureAt(), timeline, forecasts(List.of(timeline)));
    }

    public List<Comparison> compare(TripRequest request, List<Instant> departures) {
        Route route = routing.calculate(request);
        var timelines = departures.stream()
                .map(at -> schedule(route, new TripRequest(request.origin(), request.destination(), at, request.stops(), request.routeId())))
                .toList();
        var forecasts = forecasts(timelines);
        List<Comparison> comparisons = new ArrayList<>();
        for (int index = 0; index < departures.size(); index++) {
            TripPlan plan = assemble(route, departures.get(index), timelines.get(index), forecasts);
            comparisons.add(new Comparison(plan.departureAt(), plan.arrivalAt(), plan.provinces()));
        }
        return List.copyOf(comparisons);
    }

    public List<String> suggestPlaces(String query) {
        return routing.suggestPlaces(query);
    }

    public List<RouteOption> alternatives(TripRequest request) {
        return routing.alternatives(request).stream().map(route -> {
            var last = route.points().getLast();
            var provinces = route.points().stream().map(Route.Point::province)
                    .filter(province -> !"OUTSIDE".equals(province.code()))
                    .distinct().map(Route.Province::name).toList();
            return new RouteOption(route.id(), last.distanceFromStartMeters(), last.drivingElapsed().toSeconds(),
                    provinces, route.geometry());
        }).toList();
    }

    private Map<Query, Forecast> forecasts(List<List<TimedPoint>> timelines) {
        var queries = timelines.stream().flatMap(List::stream)
                .flatMap(point -> point.queries().stream())
                .collect(Collectors.toCollection(LinkedHashSet::new));
        return weather.forecast(queries);
    }

    private static TripPlan assemble(Route route, Instant departure, List<TimedPoint> timeline,
            Map<Query, Forecast> forecasts) {
        List<Passage> passages = timeline.stream().map(point -> new Passage(
                point.point().coordinate(),
                point.point().province(),
                point.arrival(),
                point.departure(),
                point.point().stopIndex(),
                point.point().geometryIndex(),
                point.queries().stream()
                        .map(query -> new WeatherReading(query.at(), forecasts.getOrDefault(query, Forecast.UNAVAILABLE)))
                        .toList()
        )).toList();

        return new TripPlan(route.demo(), departure, passages.getLast().arrivalAt(),
                passages, route.geometry(), summarizeProvinces(passages, route.points()), route.id());
    }

    private static List<TimedPoint> schedule(Route route, TripRequest request) {
        List<TimedPoint> points = new ArrayList<>();
        Duration elapsedStops = Duration.ZERO;
        for (Route.Point point : route.points()) {
            Instant arrival = request.departureAt().plus(point.drivingElapsed()).plus(elapsedStops);
            Duration dwell = point.stopIndex() == null
                    ? Duration.ZERO : request.stops().get(point.stopIndex()).duration();
            Instant departure = arrival.plus(dwell);
            List<Query> queries = new ArrayList<>();
            queries.add(new Query(point.coordinate(), arrival));
            for (Instant hour = arrival.truncatedTo(ChronoUnit.HOURS).plus(1, ChronoUnit.HOURS);
                    hour.isBefore(departure);
                    hour = hour.plus(1, ChronoUnit.HOURS)) {
                queries.add(new Query(point.coordinate(), hour));
            }
            if (!dwell.isZero()) {
                queries.add(new Query(point.coordinate(), departure));
            }
            points.add(new TimedPoint(point, arrival, departure, queries));
            elapsedStops = elapsedStops.plus(dwell);
        }
        return points;
    }

    private static List<ProvinceVisit> summarizeProvinces(List<Passage> route, List<Route.Point> points) {
        List<ProvinceVisit> provinces = new ArrayList<>();
        int start = 0;
        while (start < route.size()) {
            var province = route.get(start).province();
            int end = start + 1;
            while (end < route.size() && route.get(end).province().code().equals(province.code())) {
                end++;
            }
            WeatherReading highlight = route.subList(start, end).stream()
                    .flatMap(point -> point.weather().stream())
                    .max(Comparator.comparingInt((WeatherReading reading) -> reading.forecast().displayPriority())
                            .thenComparingDouble(reading -> reading.forecast().temperatureC() == null
                                    ? Double.NEGATIVE_INFINITY : -reading.forecast().temperatureC()))
                    .orElseThrow();
            Route.Point first = points.get(start);
            Route.Point last = points.get(end - 1);
            Double distance = last.distanceFromStartMeters() == null || first.distanceFromStartMeters() == null
                    ? null : last.distanceFromStartMeters() - first.distanceFromStartMeters();
            long drivingSeconds = Math.round(last.drivingElapsed().minus(first.drivingElapsed()).toMillis() / 1000.0);
            provinces.add(new ProvinceVisit(province, route.get(start).arrivalAt(),
                    route.get(end - 1).departureAt(), highlight, distance, drivingSeconds));
            start = end;
        }
        return List.copyOf(provinces);
    }

    private record TimedPoint(Route.Point point, Instant arrival, Instant departure, List<Query> queries) {}

    public record Comparison(Instant departureAt, Instant arrivalAt, List<ProvinceVisit> provinces) {}

    public record RouteOption(String id, Double distanceMeters, long drivingSeconds, List<String> provinces,
            List<Route.Coordinate> geometry) {}
}
