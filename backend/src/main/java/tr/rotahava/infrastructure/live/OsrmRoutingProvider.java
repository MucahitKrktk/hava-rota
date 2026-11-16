package tr.rotahava.infrastructure.live;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Semaphore;
import java.util.stream.Collectors;
import tools.jackson.databind.JsonNode;
import tr.rotahava.application.ProviderUnavailable;
import tr.rotahava.application.RoutingProvider;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.TripRequest;

final class OsrmRoutingProvider implements RoutingProvider {
    private static final Map<String, String> PROVINCE_CENTERS = Map.of(
            "kocaeli", "İzmit,Kocaeli", "sakarya", "Adapazarı,Sakarya", "hatay", "Antakya,Hatay");
    private static final String BAD_ROUTE = "Rota servisi eksik veya geçersiz yol verisi döndürdü. Tekrar dene.";
    private static final String BAD_GEOCODING = "Yer arama servisi geçersiz veri döndürdü. Tekrar dene.";
    private static final java.util.regex.Pattern TYPED_COORDINATE = java.util.regex.Pattern.compile(
            "(?:[^()0-9-]*\\()?\\s*(-?\\d{1,2}\\.\\d{1,7})\\s*,\\s*(-?\\d{1,3}\\.\\d{1,7})\\s*\\)?");
    private static final double MAX_ROUTE_METERS = 30_000_000;
    private static final double MAX_ROUTE_SECONDS = 31 * 86_400;
    private final LiveHttp http;
    private final RouteSampler sampler;
    private final String geocodingUrl;
    private final String routeUrl;
    private final Semaphore routeQueue = new Semaphore(5);
    private long nextRequestNanos = System.nanoTime();

    OsrmRoutingProvider(LiveHttp http, RouteSampler sampler, String geocodingUrl, String routeUrl) {
        this.http = http;
        this.sampler = sampler;
        this.geocodingUrl = geocodingUrl;
        this.routeUrl = routeUrl;
    }

    @Override
    public Route calculate(TripRequest request) {
        List<Route> routes = routes(request, request.routeId() != null);
        if (request.routeId() == null) return routes.getFirst();
        return routes.stream().filter(route -> request.routeId().equals(route.id())).findFirst()
                .orElseThrow(RouteChoiceUnavailable::new);
    }

    @Override
    public List<Route> alternatives(TripRequest request) {
        return routes(request, true);
    }

    private List<Route> routes(TripRequest request, boolean alternatives) {
        var names = new ArrayList<String>();
        names.add(request.origin());
        request.stops().forEach(stop -> names.add(stop.location()));
        names.add(request.destination());
        var resolved = new HashMap<String, Coordinate>();
        List<Coordinate> waypoints = names.stream()
                .map(name -> resolved.computeIfAbsent(fold(name), ignored -> geocode(name)))
                .toList();
        if (waypoints.stream().distinct().count() != waypoints.size()) {
            throw new UnsupportedRoute("Başlangıç, varış ve ara noktalar için farklı yerler seç.");
        }

        String coordinates = waypoints.stream().map(point -> point.longitude() + "," + point.latitude())
                .collect(Collectors.joining(";"));
        URI uri = URI.create(routeUrl + coordinates
                + "?overview=full&geometries=geojson&annotations=duration,distance&generate_hints=false"
                + (alternatives && request.stops().isEmpty() ? "&alternatives=2" : ""));
        awaitRouteSlot();
        JsonNode result = http.get(uri, "Rota servisi", true);
        if ("NoRoute".equals(result.path("code").asText()) || "NoSegment".equals(result.path("code").asText())) {
            throw new UnsupportedRoute("Bu yerler arasında sürüş rotası bulunamadı.");
        }
        JsonNode candidates = result.path("routes");
        if (!"Ok".equals(result.path("code").asText()) || !candidates.isArray() || candidates.isEmpty()) {
            throw incompleteRoute();
        }
        var routes = new ArrayList<Route>();
        var ids = new LinkedHashSet<String>();
        for (JsonNode candidate : candidates) {
            String id = routeId(candidate);
            if (ids.add(id)) routes.add(sampler.sample(vertices(candidate, waypoints.size() - 1), id));
            if (routes.size() == 3) break;
        }
        return List.copyOf(routes);
    }

    private static String routeId(JsonNode route) {
        try {
            byte[] geometry = route.path("geometry").path("coordinates").toString().getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(geometry));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private Coordinate geocode(String name) {
        Coordinate typed = typedCoordinate(name);
        if (typed != null) return typed;
        String search = PROVINCE_CENTERS.getOrDefault(fold(name), name);
        return choosePlace(search(search, 50), name, search);
    }

    /**
     * Reads a device location sent as "lat, lon" or "Konumum (lat, lon)". Returns null for an ordinary
     * place name. Coordinates outside Turkey's bounding box are refused, like foreign place names.
     */
    static Coordinate typedCoordinate(String name) {
        var match = TYPED_COORDINATE.matcher(name.strip());
        if (!match.matches()) return null;
        double latitude = Double.parseDouble(match.group(1));
        double longitude = Double.parseDouble(match.group(2));
        if (latitude < 35.5 || latitude > 42.5 || longitude < 25.5 || longitude > 45) {
            throw new UnsupportedRoute("Konumun Türkiye dışında görünüyor. Başlangıç için bir il veya ilçe adı yaz.");
        }
        return new Coordinate(latitude, longitude);
    }

    @Override
    public List<String> suggestPlaces(String query) {
        return placeSuggestions(search(query, 30), query);
    }

    private JsonNode search(String query, int count) {
        URI uri = URI.create(geocodingUrl + "?countryCode=TR&language=tr&count=" + count + "&name="
                + URLEncoder.encode(query, StandardCharsets.UTF_8));
        return http.get(uri, "Yer arama servisi");
    }

    private static JsonNode placeHits(JsonNode response) {
        JsonNode hits = response.path("results");
        if (!response.isObject() || response.path("error").asBoolean(false) || (!hits.isMissingNode() && !hits.isArray())) {
            throw invalidGeocoding();
        }
        return hits;
    }

    static List<String> placeSuggestions(JsonNode response, String query) {
        String prefix = fold(query.split(",", 2)[0]);
        var places = new LinkedHashSet<String>();
        for (JsonNode hit : placeHits(response)) {
            String feature = hit.path("feature_code").asText();
            if (!"TR".equals(hit.path("country_code").asText()) || !feature.startsWith("PPL")) continue;
            String name = hit.path("name").asText().strip();
            String province = hit.path("admin1").asText().strip();
            String normalizedName = fold(name);
            if (name.isEmpty() || province.isEmpty() || !normalizedName.startsWith(prefix)) continue;
            int priority = placePriority(hit, normalizedName, feature, areaName(province));
            if (priority < 2) continue;
            String label = priority == 3 ? name : name + ", " + province;
            if (label.length() <= 160) places.add(label);
            if (places.size() == 6) break;
        }
        return List.copyOf(places);
    }

    static Coordinate choosePlace(JsonNode response, String input, String search) {
        String[] parts = search.split(",", 2);
        String place = fold(parts[0]);
        String province = parts.length == 2 ? areaName(parts[1]) : "";
        JsonNode best = null;
        Coordinate coordinates = null;
        int bestPriority = -1;
        boolean ambiguous = false;
        for (JsonNode hit : placeHits(response)) {
            String feature = hit.path("feature_code").asText();
            if (!"TR".equals(hit.path("country_code").asText()) || !feature.startsWith("PPL")) continue;
            if (!place.equals(fold(hit.path("name").asText()))) continue;
            String admin1 = areaName(hit.path("admin1").asText());
            if (!province.isEmpty() && !province.equals(admin1)) continue;

            int priority = placePriority(hit, place, feature, admin1);
            if (priority < bestPriority) continue;
            Coordinate candidate = coordinate(hit.path("longitude"), hit.path("latitude"), BAD_GEOCODING);
            if (priority > bestPriority) {
                best = hit;
                coordinates = candidate;
                bestPriority = priority;
                ambiguous = false;
            } else if (Math.hypot(coordinates.longitude() - candidate.longitude(), coordinates.latitude() - candidate.latitude()) > .02) {
                ambiguous = true;
            } else if (hit.path("population").asLong() > best.path("population").asLong()) {
                best = hit;
                coordinates = candidate;
            }
        }
        if (best == null) {
            throw new UnsupportedRoute("Türkiye’de “" + input + "” bulunamadı. İl veya ilçe adını kontrol et.");
        }
        if (ambiguous) {
            throw new UnsupportedRoute("“" + input + "” birden fazla yere karşılık geliyor. İlçeyi “İlçe, İl” biçiminde yaz.");
        }
        return coordinates;
    }

    private static int placePriority(JsonNode hit, String place, String feature, String admin1) {
        if (feature.equals("PPLC") || (feature.equals("PPLA") && place.equals(admin1))) return 3;
        if (feature.startsWith("PPLA") || place.equals(areaName(hit.path("admin2").asText()))) return 2;
        return feature.equals("PPL") ? 1 : 0;
    }

    private void awaitRouteSlot() {
        if (!routeQueue.tryAcquire()) {
            throw new Busy("Rota servisi yoğun. Birkaç saniye sonra tekrar dene.");
        }
        try {
            limitRequestRate();
        } finally {
            routeQueue.release();
        }
    }

    private synchronized void limitRequestRate() {
        long remaining = nextRequestNanos - System.nanoTime();
        try {
            if (remaining > 0) Thread.sleep(java.time.Duration.ofNanos(remaining));
            nextRequestNanos = System.nanoTime() + 1_000_000_000L;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new ProviderUnavailable("Rota isteği kesildi. Tekrar dene.", error);
        }
    }

    static List<RouteSampler.Vertex> vertices(JsonNode route, int expectedLegs) {
        JsonNode geometry = route.path("geometry").path("coordinates");
        JsonNode legs = route.path("legs");
        if (geometry.size() < 2 || legs.size() != expectedLegs) throw incompleteRoute();
        var points = new ArrayList<RouteSampler.Vertex>(geometry.size());
        points.add(new RouteSampler.Vertex(coordinate(geometry.get(0)), 0, 0, null));
        int vertex = 0;
        double elapsedSeconds = 0;
        double elapsedMeters = 0;
        for (int legIndex = 0; legIndex < legs.size(); legIndex++) {
            JsonNode leg = legs.get(legIndex);
            JsonNode times = leg.path("annotation").path("duration");
            JsonNode distances = leg.path("annotation").path("distance");
            if (times.isEmpty() || times.size() != distances.size() || vertex + times.size() >= geometry.size()) {
                throw incompleteRoute();
            }
            double total = 0;
            for (JsonNode time : times) total += nonNegative(time, MAX_ROUTE_SECONDS);
            double legSeconds = nonNegative(leg.path("duration"), MAX_ROUTE_SECONDS);
            if (elapsedSeconds + legSeconds > MAX_ROUTE_SECONDS) throw incompleteRoute();
            double spent = 0;
            for (int i = 0; i < times.size(); i++) {
                spent += times.get(i).asDouble();
                elapsedMeters += nonNegative(distances.get(i), MAX_ROUTE_METERS);
                if (elapsedMeters > MAX_ROUTE_METERS) throw incompleteRoute();
                boolean atWaypoint = i == times.size() - 1;
                Integer stop = atWaypoint && legIndex < legs.size() - 1 ? legIndex : null;
                // Normalize segment times to the leg total, which includes turns.
                double fraction = atWaypoint ? 1 : total > 0 ? spent / total : (i + 1.0) / times.size();
                points.add(new RouteSampler.Vertex(coordinate(geometry.get(++vertex)),
                        elapsedSeconds + legSeconds * fraction, elapsedMeters, stop));
            }
            elapsedSeconds += legSeconds;
        }
        if (vertex != geometry.size() - 1) throw incompleteRoute();
        return points;
    }

    private static Coordinate coordinate(JsonNode xy) {
        return coordinate(xy.path(0), xy.path(1), BAD_ROUTE);
    }

    private static Coordinate coordinate(JsonNode longitude, JsonNode latitude, String message) {
        double x = longitude.asDouble();
        double y = latitude.asDouble();
        if (!longitude.isNumber() || !latitude.isNumber()
                || !Double.isFinite(x) || !Double.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) {
            throw new ProviderUnavailable(message);
        }
        return new Coordinate(y, x);
    }

    private static double nonNegative(JsonNode node, double max) {
        double value = node.asDouble();
        if (!node.isNumber() || !Double.isFinite(value) || value < 0 || value > max) throw incompleteRoute();
        return value;
    }

    private static ProviderUnavailable incompleteRoute() {
        return new ProviderUnavailable(BAD_ROUTE);
    }

    private static ProviderUnavailable invalidGeocoding() {
        return new ProviderUnavailable(BAD_GEOCODING);
    }

    private static String areaName(String text) {
        return fold(text).replaceFirst(" (ili|ilcesi)$", "");
    }

    private static String fold(String text) {
        return Normalizer.normalize(text.strip().toLowerCase(Locale.forLanguageTag("tr")), Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "").replace('ı', 'i');
    }
}
