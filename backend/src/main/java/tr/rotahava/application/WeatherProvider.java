package tr.rotahava.application;

import java.time.Instant;
import java.util.Map;
import java.util.Set;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Route.Coordinate;

public interface WeatherProvider {
    // A provider may omit queries for which it has no forecast.
    Map<Query, Forecast> forecast(Set<Query> queries);

    record Query(Coordinate coordinate, Instant at) {}
}
