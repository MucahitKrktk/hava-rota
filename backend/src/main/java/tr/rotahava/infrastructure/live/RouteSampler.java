package tr.rotahava.infrastructure.live;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.Route.Point;
import tr.rotahava.domain.Route.Province;

import static tr.rotahava.infrastructure.live.ProvinceIndex.OUTSIDE;

final class RouteSampler {
    private static final double SAMPLE_METERS = 15_000;
    private static final double MAX_PROVINCE_GAP_METERS = 5_000;
    private final ProvinceIndex provinces;

    RouteSampler(ProvinceIndex provinces) {
        this.provinces = provinces;
    }

    Route sample(List<Vertex> vertices) {
        return sample(vertices, null);
    }

    Route sample(List<Vertex> vertices, String routeId) {
        var points = new ArrayList<Point>();
        var geometry = new ArrayList<Coordinate>();
        geometry.add(vertices.getFirst().coordinate());
        Province previous = null;
        ProvinceGap gap = null;
        double lastSampleMeters = 0;
        for (int i = 1; i < vertices.size(); i++) {
            Vertex from = vertices.get(i - 1);
            Vertex to = vertices.get(i);
            List<Double> cuts = provinces.cuts(from.coordinate(), to.coordinate());
            for (int j = 1; j < cuts.size(); j++) {
                double start = cuts.get(j - 1);
                double end = cuts.get(j);
                Vertex entry = between(from, to, start);
                Vertex exit = between(from, to, end);
                Province province = provinces.provinceAt(between(from, to, (start + end) / 2).coordinate());
                if (!province.equals(previous)) {
                    int geometryIndex = geometry.size() - 1;
                    if (gap != null && province.equals(gap.province())
                            && entry.meters() - gap.startMeters() <= MAX_PROVINCE_GAP_METERS) {
                        assignGap(points, gap);
                    } else if (previous != null) {
                        add(points, entry, previous, geometryIndex, null);
                    }
                    gap = province.equals(OUTSIDE) && previous != null
                            ? new ProvinceGap(previous, points.size(), entry.meters()) : null;
                    add(points, entry, province, geometryIndex, null);
                    lastSampleMeters = entry.meters();
                    previous = province;
                }
                while (lastSampleMeters + SAMPLE_METERS < exit.meters()) {
                    double nextMeters = lastSampleMeters + SAMPLE_METERS;
                    double fraction = (nextMeters - from.meters()) / (to.meters() - from.meters());
                    Vertex sample = between(from, to, fraction);
                    geometry.add(sample.coordinate());
                    add(points, sample, province, geometry.size() - 1, null);
                    lastSampleMeters = nextMeters;
                }
                geometry.add(exit.coordinate());
                boolean finalVertex = end == 1 && i == vertices.size() - 1;
                if (exit.stopIndex() != null || finalVertex) {
                    add(points, exit, province, geometry.size() - 1, exit.stopIndex());
                    lastSampleMeters = exit.meters();
                }
            }
        }
        return new Route(points, false, geometry, routeId);
    }

    private static void assignGap(List<Point> points, ProvinceGap gap) {
        // Both sides of the short gap are in the same province. Keep road samples and stops.
        for (int index = gap.firstPoint() + 1; index < points.size(); index++) {
            Point point = points.get(index);
            points.set(index, new Point(point.coordinate(), gap.province(), point.drivingElapsed(),
                    point.stopIndex(), point.geometryIndex(), point.distanceFromStartMeters()));
        }
        // The synthetic entry point duplicates the previous province's boundary sample.
        points.remove(gap.firstPoint());
    }

    private static Vertex between(Vertex from, Vertex to, double fraction) {
        if (fraction == 0) return from;
        if (fraction == 1) return to;
        Coordinate a = from.coordinate();
        Coordinate b = to.coordinate();
        return new Vertex(new Coordinate(lerp(a.latitude(), b.latitude(), fraction),
                lerp(a.longitude(), b.longitude(), fraction)),
                lerp(from.seconds(), to.seconds(), fraction), lerp(from.meters(), to.meters(), fraction), null);
    }

    private static double lerp(double from, double to, double fraction) {
        return from + (to - from) * fraction;
    }

    private static void add(List<Point> points, Vertex vertex, Province province, int index, Integer stopIndex) {
        Duration elapsed = Duration.ofMillis(Math.round(vertex.seconds() * 1000));
        if (!points.isEmpty() && stopIndex == null) {
            Point previous = points.getLast();
            if (previous.geometryIndex() == index && previous.province().equals(province)) return;
        }
        points.add(new Point(vertex.coordinate(), province, elapsed, stopIndex, index, vertex.meters()));
    }

    private record ProvinceGap(Province province, int firstPoint, double startMeters) {}

    record Vertex(Coordinate coordinate, double seconds, double meters, Integer stopIndex) {}
}
