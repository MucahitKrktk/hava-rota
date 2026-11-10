package tr.rotahava.infrastructure.live;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeSet;
import java.util.zip.GZIPInputStream;
import org.locationtech.jts.algorithm.RobustLineIntersector;
import org.locationtech.jts.algorithm.locate.IndexedPointInAreaLocator;
import org.locationtech.jts.geom.Envelope;
import org.locationtech.jts.geom.Geometry;
import org.locationtech.jts.geom.GeometryFactory;
import org.locationtech.jts.geom.LineSegment;
import org.locationtech.jts.geom.LinearRing;
import org.locationtech.jts.geom.Location;
import org.locationtech.jts.geom.Polygon;
import org.locationtech.jts.geom.util.GeometryFixer;
import org.locationtech.jts.index.strtree.STRtree;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.Route.Province;

final class ProvinceIndex {
    static final Province OUTSIDE = new Province("OUTSIDE", "İl sınırı dışında");
    private static final GeometryFactory FACTORY = new GeometryFactory();
    private static final double FRACTION_EPSILON = 1e-8;
    private final STRtree provinces = new STRtree();
    private final STRtree boundaries = new STRtree();

    ProvinceIndex(ObjectMapper mapper) throws IOException {
        try (var stream = new GZIPInputStream(ProvinceIndex.class.getResourceAsStream("/geo/tur-adm1.geojson.gz"))) {
            for (JsonNode feature : mapper.readTree(stream).path("features")) {
                var props = feature.path("properties");
                var province = new Province(props.path("shapeISO").asText(), props.path("shapeName").asText());
                var shape = feature.path("geometry");
                Geometry geometry = GeometryFixer.fix(readGeometry(shape));
                var locator = new IndexedPointInAreaLocator(geometry);
                // Prepare the locator before it is shared between requests.
                locator.locate(geometry.getCoordinate());
                provinces.insert(geometry.getEnvelopeInternal(), new Area(province, locator));
                for (int i = 0; i < geometry.getNumGeometries(); i++) {
                    Polygon polygon = (Polygon) geometry.getGeometryN(i);
                    addEdges(polygon.getExteriorRing());
                    for (int j = 0; j < polygon.getNumInteriorRing(); j++) addEdges(polygon.getInteriorRingN(j));
                }
            }
        }
        if (provinces.size() != 81) throw new IOException("Türkiye il sınırı verisi eksik.");
        provinces.build();
        boundaries.build();
    }

    Province provinceAt(Coordinate point) {
        var xy = xy(point);
        for (Object candidate : provinces.query(new Envelope(xy))) {
            var area = (Area) candidate;
            int location = area.locator().locate(xy);
            if (location == Location.INTERIOR) return area.province();
        }
        return OUTSIDE;
    }

    List<Double> cuts(Coordinate from, Coordinate to) {
        var line = new LineSegment(xy(from), xy(to));
        var intersections = new TreeSet<Double>();
        var intersector = new RobustLineIntersector();
        for (Object candidate : boundaries.query(new Envelope(line.p0, line.p1))) {
            var edge = (LineSegment) candidate;
            intersector.computeIntersection(line.p0, line.p1, edge.p0, edge.p1);
            for (int i = 0; i < intersector.getIntersectionNum(); i++) {
                double fraction = line.segmentFraction(intersector.getIntersection(i));
                if (fraction > FRACTION_EPSILON && fraction < 1 - FRACTION_EPSILON) intersections.add(fraction);
            }
        }
        var result = new ArrayList<Double>();
        result.add(0.0);
        for (double fraction : intersections) {
            if (fraction - result.getLast() > FRACTION_EPSILON) result.add(fraction);
        }
        result.add(1.0);
        return result;
    }

    private void addEdges(LinearRing ring) {
        var coordinates = ring.getCoordinates();
        for (int i = 1; i < coordinates.length; i++) {
            var edge = new LineSegment(coordinates[i - 1], coordinates[i]);
            boundaries.insert(new Envelope(edge.p0, edge.p1), edge);
        }
    }

    private static Geometry readGeometry(JsonNode shape) {
        JsonNode coordinates = shape.path("coordinates");
        if ("Polygon".equals(shape.path("type").asText())) return polygon(coordinates);
        var polygons = new Polygon[coordinates.size()];
        for (int i = 0; i < polygons.length; i++) polygons[i] = polygon(coordinates.get(i));
        return FACTORY.createMultiPolygon(polygons);
    }

    private static Polygon polygon(JsonNode rings) {
        var holes = new LinearRing[rings.size() - 1];
        for (int i = 0; i < holes.length; i++) holes[i] = ring(rings.get(i + 1));
        return FACTORY.createPolygon(ring(rings.get(0)), holes);
    }

    private static LinearRing ring(JsonNode points) {
        var coordinates = new org.locationtech.jts.geom.Coordinate[points.size()];
        for (int i = 0; i < coordinates.length; i++) {
            var point = points.get(i);
            coordinates[i] = new org.locationtech.jts.geom.Coordinate(point.get(0).asDouble(), point.get(1).asDouble());
        }
        return FACTORY.createLinearRing(coordinates);
    }

    private static org.locationtech.jts.geom.Coordinate xy(Coordinate point) {
        return new org.locationtech.jts.geom.Coordinate(point.longitude(), point.latitude());
    }

    private record Area(Province province, IndexedPointInAreaLocator locator) {}
}
