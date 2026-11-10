package tr.rotahava.domain;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

public record TripRequest(String origin, String destination, Instant departureAt, List<Stop> stops, String routeId) {
    public TripRequest {
        stops = List.copyOf(stops);
    }

    public TripRequest(String origin, String destination, Instant departureAt, List<Stop> stops) {
        this(origin, destination, departureAt, stops, null);
    }

    public record Stop(String location, Duration duration) {}
}
