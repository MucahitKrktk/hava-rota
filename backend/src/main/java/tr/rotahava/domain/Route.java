package tr.rotahava.domain;

import java.time.Duration;
import java.util.List;

public record Route(List<Point> points, boolean demo, List<Coordinate> geometry, String id) {
    public Route {
        points = List.copyOf(points);
        geometry = List.copyOf(geometry);
    }

    public Route(List<Point> points, boolean demo) {
        this(points, demo, points.stream().map(Point::coordinate).toList(), null);
    }

    public record Coordinate(double latitude, double longitude) {}

    public record Province(String code, String name) {}

    // Time spent driving since the origin. A stop index refers to the request's ordered stops.
    public record Point(Coordinate coordinate, Province province, Duration drivingElapsed, Integer stopIndex,
            Integer geometryIndex, Double distanceFromStartMeters) {
        public Point(Coordinate coordinate, Province province, Duration drivingElapsed, Integer stopIndex) {
            this(coordinate, province, drivingElapsed, stopIndex, null, null);
        }
    }
}
