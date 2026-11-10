package tr.rotahava.api;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@ActiveProfiles("demo")
class TripPlanApiTest {
    @TestBean
    private Clock clock;
    @Autowired
    private WebApplicationContext context;
    private MockMvc api;

    static Clock clock() {
        return Clock.fixed(Instant.parse("2026-11-09T05:00:00Z"), ZoneOffset.UTC);
    }

    @BeforeEach
    void setup() {
        api = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void rejectsElapsedDeparturesBeforePlanningOrLookingUpRoutes() throws Exception {
        for (String path : new String[]{"/api/v1/trip-plans", "/api/v1/trip-plans/routes"}) {
            api.perform(post(path).contentType(MediaType.APPLICATION_JSON).content("""
                    {"origin":"Ankara","destination":"İstanbul","departureAt":"2026-11-09T07:59:00+03:00"}
                    """))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.detail").value("Çıkış saati geçti. İleri bir tarih ve saat seç."));
        }
        api.perform(post("/api/v1/trip-plans/compare").contentType(MediaType.APPLICATION_JSON).content("""
                {"trip":{"origin":"Ankara","destination":"İstanbul","departureAt":"2026-11-09T09:00:00+03:00"},
                 "alternatives":["2026-11-09T05:00:00Z"]}
                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("Çıkış saati geçti. İleri bir tarih ve saat seç."));
    }

    @Test
    void includesAllProvincesWithoutStops() throws Exception {
        api.perform(post("/api/v1/trip-plans").contentType(MediaType.APPLICATION_JSON).content("""
                {
                  "origin": "Ankara", "destination": "İstanbul",
                  "departureAt": "2026-11-09T09:00:00+03:00"
                }
                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.demo").value(true))
                .andExpect(jsonPath("$.arrivalAt").value("2026-11-09T10:45:00Z"))
                .andExpect(jsonPath("$.provinces[*].province.name",
                        org.hamcrest.Matchers.contains("Ankara", "Bolu", "Düzce", "Sakarya", "Kocaeli", "İstanbul")))
                .andExpect(jsonPath("$.provinces[1].highlight.forecast.condition").value("SNOW"))
                .andExpect(jsonPath("$.provinces[2].highlight.forecast.condition").value("RAIN"));
    }

    @Test
    void shiftsDownstreamForecastsAndSamplesTheStopPeriod() throws Exception {
        api.perform(post("/api/v1/trip-plans").contentType(MediaType.APPLICATION_JSON).content("""
                {
                  "origin": "Ankara", "destination": "Istanbul",
                  "departureAt": "2026-11-09T09:00:00+03:00",
                  "stops": [{"location": "Bolu", "minutes": 120}, {"location": "Düzce", "minutes": 30}]
                }
                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.arrivalAt").value("2026-11-09T13:15:00Z"))
                .andExpect(jsonPath("$.provinces.length()").value(6))
                .andExpect(jsonPath("$.route[2].arrivalAt").value("2026-11-09T08:02:00Z"))
                .andExpect(jsonPath("$.route[2].departureAt").value("2026-11-09T10:02:00Z"))
                .andExpect(jsonPath("$.route[2].weather[*].at",
                        org.hamcrest.Matchers.contains("2026-11-09T08:02:00Z", "2026-11-09T09:00:00Z",
                                "2026-11-09T10:00:00Z", "2026-11-09T10:02:00Z")))
                .andExpect(jsonPath("$.provinces[2].from").value("2026-11-09T11:14:00Z"))
                .andExpect(jsonPath("$.provinces[4].highlight.forecast.condition").value("CLOUDY"));
    }

    @Test
    void rejectsUnsupportedTripsAndInvalidStopDurations() throws Exception {
        api.perform(post("/api/v1/trip-plans").contentType(MediaType.APPLICATION_JSON).content("""
                {
                  "origin": "İzmir", "destination": "İstanbul",
                  "departureAt": "2026-11-09T09:00:00+03:00"
                }
                """))
                .andExpect(status().is(422));
        api.perform(post("/api/v1/trip-plans").contentType(MediaType.APPLICATION_JSON).content("""
                {
                  "origin": "Ankara", "destination": "İstanbul",
                  "departureAt": "2026-11-09T09:00:00+03:00",
                  "stops": [{"location": "Bolu", "minutes": -5}]
                }
                """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsFractionalStopMinutesAndNumericPlaceNames() throws Exception {
        api.perform(post("/api/v1/trip-plans")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"origin":"Ankara","destination":"İstanbul",
                                 "departureAt":"2026-11-09T09:00:00+03:00",
                                 "stops":[{"location":"Bolu","minutes":1.9}]}
                                """))
                .andExpect(status().isBadRequest());
        api.perform(post("/api/v1/trip-plans")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"origin":123,"destination":"İstanbul",
                                 "departureAt":"2026-11-09T09:00:00+03:00"}
                                """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void comparesTheSameStopsAcrossMidnight() throws Exception {
        api.perform(post("/api/v1/trip-plans/compare").contentType(MediaType.APPLICATION_JSON).content("""
                {
                  "trip":{"origin":"Ankara","destination":"İstanbul","departureAt":"2026-11-09T22:30:00+03:00",
                    "stops":[{"location":"Bolu","minutes":45}]},
                  "alternatives":["2026-11-09T20:30:00+03:00","2026-11-10T00:30:00+03:00"]
                }
                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].arrivalAt").value("2026-11-10T01:00:00Z"))
                .andExpect(jsonPath("$[1].arrivalAt").value("2026-11-09T23:00:00Z"))
                .andExpect(jsonPath("$[2].arrivalAt").value("2026-11-10T03:00:00Z"))
                .andExpect(jsonPath("$[0].provinces[2].from").value("2026-11-09T23:29:00Z"))
                .andExpect(jsonPath("$[2].provinces[2].from").value("2026-11-10T01:29:00Z"))
                .andExpect(jsonPath("$[2].geometry").doesNotExist());
    }

    @Test
    void rejectsDuplicateDeparturesEvenWithDifferentOffsets() throws Exception {
        api.perform(post("/api/v1/trip-plans/compare").contentType(MediaType.APPLICATION_JSON).content("""
                {"trip":{"origin":"Ankara","destination":"İstanbul","departureAt":"2026-11-09T09:00:00+03:00"},
                 "alternatives":["2026-11-09T06:00:00Z"]}
                """)).andExpect(status().isBadRequest());
    }

    @Test
    void returnsPlaceSuggestionsAndSkipsShortQueries() throws Exception {
        api.perform(get("/api/v1/places").param("q", "ist"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0]").value("İstanbul"));
        api.perform(get("/api/v1/places").param("q", "is"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void passesThroughAWaypointWithoutAddingStopTime() throws Exception {
        api.perform(post("/api/v1/trip-plans").contentType(MediaType.APPLICATION_JSON).content("""
                {"origin":"Ankara","destination":"İstanbul","departureAt":"2026-11-09T09:00:00+03:00",
                 "stops":[{"location":"Bolu","minutes":0}]}
                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.arrivalAt").value("2026-11-09T10:45:00Z"))
                .andExpect(jsonPath("$.route[2].stopIndex").value(0))
                .andExpect(jsonPath("$.route[2].departureAt").value("2026-11-09T08:02:00Z"))
                .andExpect(jsonPath("$.route[2].weather.length()").value(1));
    }
}
