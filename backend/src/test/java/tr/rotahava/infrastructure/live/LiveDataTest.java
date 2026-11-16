package tr.rotahava.infrastructure.live;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tr.rotahava.application.ProviderUnavailable;
import tr.rotahava.application.RoutingProvider.UnsupportedRoute;
import tr.rotahava.application.TripPlanner;
import tr.rotahava.domain.Forecast.Condition;
import tr.rotahava.domain.Route.Coordinate;
import tr.rotahava.domain.TripRequest;

import static org.junit.jupiter.api.Assertions.*;

class LiveDataTest {
    private final JsonMapper mapper = new JsonMapper();

    @Test
    void findsProvinceTransitionsEvenWithoutAnIntermediateRoadVertex() throws Exception {
        var sampler = new RouteSampler(new ProvinceIndex(mapper));
        var route = sampler.sample(List.of(
                new RouteSampler.Vertex(new Coordinate(38.414, 27.138), 0, 0, null),
                new RouteSampler.Vertex(new Coordinate(38.614, 27.426), 2400, 40_000, null)
        ));

        var points = route.points();
        assertEquals("İzmir", points.getFirst().province().name());
        assertEquals("Manisa", points.getLast().province().name());
        var entry = points.stream().filter(point -> "Manisa".equals(point.province().name())).findFirst().orElseThrow();
        assertTrue(entry.drivingElapsed().compareTo(Duration.ZERO) > 0);
        assertTrue(entry.drivingElapsed().compareTo(Duration.ofMinutes(40)) < 0);
        assertEquals(entry.coordinate(), route.geometry().get(entry.geometryIndex()));
        var plan = new TripPlanner(request -> route, queries -> Map.of())
                .plan(new TripRequest("İzmir", "Manisa", Instant.EPOCH, List.of()));
        assertEquals(40_000.0, plan.provinces().stream().mapToDouble(visit -> visit.distanceMeters()).sum(), 0.01);
        assertEquals(2400, plan.provinces().stream().mapToLong(visit -> visit.drivingSeconds()).sum());
    }

    @Test
    void keepsShortBosphorusGapInIstanbulAndPreservesTimingAndStops() throws Exception {
        var provinces = new ProvinceIndex(mapper);
        var sampler = new RouteSampler(provinces);
        var west = new Coordinate(41.001298, 28.97364);
        var water = new Coordinate(41.004035, 28.989161);
        var east = new Coordinate(41.00568, 29.021727);
        assertEquals(ProvinceIndex.OUTSIDE, provinces.provinceAt(water));
        var route = sampler.sample(List.of(
                new RouteSampler.Vertex(west, 0, 0, null),
                new RouteSampler.Vertex(water, 100, 1700, 0),
                new RouteSampler.Vertex(east, 200, 3400, null)
        ));

        assertTrue(route.points().stream().allMatch(point -> "TR-34".equals(point.province().code())));
        var stop = route.points().stream().filter(point -> Integer.valueOf(0).equals(point.stopIndex())).findFirst().orElseThrow();
        assertEquals(Duration.ofSeconds(100), stop.drivingElapsed());
        assertEquals(water, route.geometry().get(stop.geometryIndex()));
        assertEquals(Duration.ofSeconds(200), route.points().getLast().drivingElapsed());
        assertEquals(route.points().size(), route.points().stream().map(point -> point.geometryIndex()).distinct().count());
    }

    @Test
    void keepsUnmatchedSegmentsWhenLongOrBetweenDifferentProvinces() throws Exception {
        var sampler = new RouteSampler(new ProvinceIndex(mapper));
        var longGap = sampler.sample(List.of(
                new RouteSampler.Vertex(new Coordinate(41.001298, 28.97364), 0, 0, null),
                new RouteSampler.Vertex(new Coordinate(41.00568, 29.021727), 900, 12_000, null)
        ));
        assertEquals("TR-34", longGap.points().getFirst().province().code());
        assertEquals("TR-34", longGap.points().getLast().province().code());
        assertTrue(longGap.points().stream().anyMatch(point -> ProvinceIndex.OUTSIDE.equals(point.province())));

        var differentProvinces = sampler.sample(List.of(
                new RouteSampler.Vertex(new Coordinate(40.653, 29.270), 0, 0, null),
                new RouteSampler.Vertex(new Coordinate(40.801, 29.432), 400, 4_000, null)
        ));
        assertEquals("TR-77", differentProvinces.points().getFirst().province().code());
        assertEquals("TR-41", differentProvinces.points().getLast().province().code());
        assertTrue(differentProvinces.points().stream().anyMatch(point -> ProvinceIndex.OUTSIDE.equals(point.province())));
    }

    @Test
    void preservesOsrmLegTimesAndMarksTheStopAtTheWaypoint() {
        var route = mapper.readTree("""
                {"geometry":{"coordinates":[[27,38],[28,39],[29,40],[30,41]]},"legs":[
                  {"duration":80,"annotation":{"duration":[20,20],"distance":[250,250]}},
                  {"duration":50,"annotation":{"duration":[40],"distance":[500]}}
                ]}
                """);
        var points = OsrmRoutingProvider.vertices(route, 2);
        assertEquals(40.0, points.get(1).seconds());
        assertEquals(0, points.get(2).stopIndex());
        assertEquals(80.0, points.get(2).seconds());
        assertEquals(130.0, points.getLast().seconds());
    }

    @Test
    void prefersAnExactDistrictCenterOverASameNamedVillage() {
        var result = mapper.readTree("""
                {"results":[
                  {"name":"Kadıköy","admin1":"Yalova","admin2":"Yalova","feature_code":"PPL",
                   "country_code":"TR","population":2741,"longitude":29.22536,"latitude":40.62015},
                  {"name":"Babadağ","admin1":"Denizli","admin2":"Babadağ İlçesi","feature_code":"PPLA2",
                   "country_code":"TR"},
                  {"name":"Kadıköy","admin1":"İstanbul","admin2":"Kadıköy","feature_code":"PPL",
                   "country_code":"TR","longitude":29.08268,"latitude":40.97882}
                ]}
                """);
        assertEquals(new Coordinate(40.97882, 29.08268),
                OsrmRoutingProvider.choosePlace(result, "Kadıköy", "Kadıköy"));
        assertEquals(java.util.List.of("Kadıköy, İstanbul"), OsrmRoutingProvider.placeSuggestions(result, "Kadık"));
    }

    @Test
    void rejectsAmbiguousPlaceNamesAtTheSamePriority() {
        var result = mapper.readTree("""
                {"results":[
                  {"name":"Kadıköy","admin1":"Yalova","feature_code":"PPL","country_code":"TR",
                   "longitude":29.22536,"latitude":40.62015},
                  {"name":"Kadıköy","admin1":"Aydın","feature_code":"PPL","country_code":"TR",
                   "longitude":27.81019,"latitude":37.82163}
                ]}
                """);
        assertThrows(UnsupportedRoute.class, () -> OsrmRoutingProvider.choosePlace(result, "Kadıköy", "Kadıköy"));
        assertEquals(new Coordinate(40.62015, 29.22536),
                OsrmRoutingProvider.choosePlace(result, "Kadıköy,Yalova", "Kadıköy,Yalova"));
    }

    @Test
    void rejectsMalformedCoordinatesInsteadOfProducingABrokenRoute() {
        var route = mapper.readTree("""
                {"geometry":{"coordinates":[[27,38],[28]]},"legs":[
                  {"duration":80,"annotation":{"duration":[80],"distance":[500]}}
                ]}
                """);
        assertThrows(ProviderUnavailable.class, () -> OsrmRoutingProvider.vertices(route, 1));
    }

    @Test
    void readsMatchingUtcHourAndLeavesMissingHoursUnavailable() {
        var hourly = mapper.readTree("""
                {"time":[3600,7200],"weather_code":[66,2],"temperature_2m":[-1.2,4],"precipitation_probability":[80,null],
                 "precipitation":[1.4,null],"snowfall":[0,null],"wind_gusts_10m":[56,null],"visibility":[950,null]}
                """);
        var weather = OpenMeteoWeatherProvider.at(hourly, 3600);
        assertEquals(Condition.FREEZING_RAIN, weather.condition());
        assertEquals(-1.2, weather.temperatureC());
        assertEquals(80, weather.precipitationProbabilityPercent());
        assertEquals(66, weather.weatherCode());
        assertEquals(1.4, weather.precipitationMm());
        assertEquals(0.0, weather.snowfallCm());
        assertEquals(56.0, weather.windGustKmh());
        assertEquals(950.0, weather.visibilityMeters());
        assertNull(OpenMeteoWeatherProvider.at(hourly, 7200).visibilityMeters());
        assertNull(OpenMeteoWeatherProvider.at(hourly, 7200).precipitationProbabilityPercent());
        assertNull(OpenMeteoWeatherProvider.at(hourly, 10_800));
    }

    @Test
    void readsADeviceLocationButKeepsPlaceNamesForTheGeocoder() {
        assertEquals(new Coordinate(39.9208, 32.8541), OsrmRoutingProvider.typedCoordinate("Konumum (39.9208, 32.8541)"));
        assertEquals(new Coordinate(41.01, 28.97), OsrmRoutingProvider.typedCoordinate("41.01,28.97"));
        assertNull(OsrmRoutingProvider.typedCoordinate("Ankara"));
        assertNull(OsrmRoutingProvider.typedCoordinate("Merkez, Bolu"));
        assertThrows(UnsupportedRoute.class, () -> OsrmRoutingProvider.typedCoordinate("Konumum (48.85, 2.35)"));
    }
}
