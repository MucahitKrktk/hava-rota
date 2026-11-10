package tr.rotahava.infrastructure.demo;

import java.text.Normalizer;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import tr.rotahava.application.RoutingProvider;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.Route.Point;
import tr.rotahava.domain.Route.Province;
import tr.rotahava.domain.TripRequest;

final class DemoRoutingProvider implements RoutingProvider {
    private static final Province ANKARA = new Province("TR-06", "Ankara");
    private static final Province BOLU = new Province("TR-14", "Bolu");
    private static final Province DUZCE = new Province("TR-81", "Düzce");
    private static final Province SAKARYA = new Province("TR-54", "Sakarya");
    private static final Province KOCAELI = new Province("TR-41", "Kocaeli");
    private static final Province ISTANBUL = new Province("TR-34", "İstanbul");

    private static final List<Point> CORRIDOR = List.of(
            point(39.933, 32.856, ANKARA, 0),
            point(40.234, 32.090, ANKARA, 47),
            point(40.736, 31.607, BOLU, 122),
            point(40.755, 31.399, BOLU, 146),
            point(40.844, 31.163, DUZCE, 194),
            point(40.735, 30.399, SAKARYA, 217),
            point(40.793, 29.936, KOCAELI, 247),
            point(41.008, 28.978, ISTANBUL, 285)
    );

    @Override
    public Route calculate(TripRequest request) {
        if (!matches(request.origin(), ANKARA) || !matches(request.destination(), ISTANBUL)) {
            throw new UnsupportedRoute("Örnek veri Ankara → İstanbul güzergâhını destekliyor.");
        }
        List<Point> points = new ArrayList<>(CORRIDOR);
        int previous = 0;
        for (int stopIndex = 0; stopIndex < request.stops().size(); stopIndex++) {
            String location = request.stops().get(stopIndex).location();
            previous = findStop(location, previous);
            Point stop = points.get(previous);
            points.set(previous, new Point(stop.coordinate(), stop.province(), stop.drivingElapsed(), stopIndex));
        }
        return new Route(points, true);
    }

    @Override
    public List<String> suggestPlaces(String query) {
        return CORRIDOR.stream().map(point -> point.province().name()).distinct()
                .filter(name -> normalize(name).startsWith(normalize(query))).toList();
    }

    private static int findStop(String location, int previous) {
        for (int index = previous + 1; index < CORRIDOR.size() - 1; index++) {
            Province province = CORRIDOR.get(index).province();
            boolean firstInProvince = !province.equals(CORRIDOR.get(index - 1).province());
            if (firstInProvince && matches(location, province)) {
                return index;
            }
        }
        throw new UnsupportedRoute("Molaları güzergâh sırasıyla ve her il için bir kez seç: Bolu, Düzce, Sakarya, Kocaeli.");
    }

    private static boolean matches(String location, Province province) {
        return normalize(location).equals(normalize(province.name()));
    }

    private static String normalize(String text) {
        return Normalizer.normalize(text.toLowerCase(Locale.forLanguageTag("tr")), Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "")
                .replace('ı', 'i');
    }

    private static Point point(double latitude, double longitude, Province province, long minutes) {
        return new Point(new Coordinate(latitude, longitude), province, Duration.ofMinutes(minutes), null);
    }
}
