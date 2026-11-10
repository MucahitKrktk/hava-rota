package tr.rotahava.application;

import java.time.Instant;
import java.util.List;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.Route.Province;

public record TripPlan(
        boolean demo,
        Instant departureAt,
        Instant arrivalAt,
        List<Passage> route,
        List<Coordinate> geometry,
        List<ProvinceVisit> provinces,
        String routeId) {

    public record Passage(
            Coordinate coordinate,
            Province province,
            Instant arrivalAt,
            Instant departureAt,
            Integer stopIndex,
            Integer geometryIndex,
            List<WeatherReading> weather) {}

    public record WeatherReading(Instant at, Forecast forecast) {}

    public record ProvinceVisit(Province province, Instant from, Instant to, WeatherReading highlight,
            Double distanceMeters, long drivingSeconds) {}
}
