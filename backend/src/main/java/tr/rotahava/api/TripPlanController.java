package tr.rotahava.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tr.rotahava.application.RoutingProvider.Busy;
import tr.rotahava.application.RoutingProvider.RouteChoiceUnavailable;
import tr.rotahava.application.RoutingProvider.UnsupportedRoute;
import tr.rotahava.application.ProviderUnavailable;
import tr.rotahava.application.TripPlan;
import tr.rotahava.application.TripPlanner;
import tr.rotahava.application.TripPlanner.Comparison;
import tr.rotahava.application.TripPlanner.RouteOption;
import tr.rotahava.domain.TripRequest;

@RestController
public class TripPlanController {
    private final TripPlanner planner;
    private final Clock clock;

    public TripPlanController(TripPlanner planner, Clock clock) {
        this.planner = planner;
        this.clock = clock;
    }

    @PostMapping("/api/v1/trip-plans")
    public TripPlan plan(@RequestBody @Valid PlanInput input) {
        requireFuture(input.departureAt().toInstant(), clock.instant());
        return planner.plan(toTrip(input));
    }

    @PostMapping("/api/v1/trip-plans/compare")
    public List<Comparison> compare(@RequestBody @Valid CompareInput input) {
        TripRequest trip = toTrip(input.trip());
        Instant now = clock.instant();
        requireFuture(trip.departureAt(), now);
        List<Instant> departures = new ArrayList<>();
        departures.add(trip.departureAt());
        for (OffsetDateTime option : input.alternatives()) {
            Instant at = option.toInstant();
            requireFuture(at, now);
            if (departures.contains(at) || Duration.between(trip.departureAt(), at).abs().compareTo(Duration.ofDays(1)) > 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Farklı ve 24 saat içindeki çıkış saatlerini seç.");
            }
            departures.add(at);
        }
        return planner.compare(trip, departures);
    }

    @PostMapping("/api/v1/trip-plans/routes")
    public List<RouteOption> routes(@RequestBody @Valid PlanInput input) {
        requireFuture(input.departureAt().toInstant(), clock.instant());
        return planner.alternatives(toTrip(input));
    }

    private static void requireFuture(Instant departure, Instant now) {
        if (!departure.isAfter(now)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Çıkış saati geçti. İleri bir tarih ve saat seç.");
        }
    }

    @GetMapping("/api/v1/places")
    public List<String> places(@RequestParam String q) {
        String query = q.strip();
        if (query.length() > 160) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return query.length() < 3 ? List.of() : planner.suggestPlaces(query);
    }

    static TripRequest toTrip(PlanInput input) {
        List<TripRequest.Stop> stops = input.stops() == null
                ? List.of()
                : input.stops().stream()
                        .map(stop -> new TripRequest.Stop(stop.location().strip(), Duration.ofMinutes(stop.minutes())))
                        .toList();
        return new TripRequest(input.origin().strip(), input.destination().strip(), input.departureAt().toInstant(),
                stops, input.routeId());
    }

    @ExceptionHandler(UnsupportedRoute.class)
    public ProblemDetail unsupportedRoute(UnsupportedRoute error) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.UNPROCESSABLE_CONTENT, error.getMessage());
    }

    @ExceptionHandler(Busy.class)
    public ResponseEntity<ProblemDetail> busy(Busy error) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, "5")
                .body(ProblemDetail.forStatusAndDetail(HttpStatus.SERVICE_UNAVAILABLE, error.getMessage()));
    }

    @ExceptionHandler(RouteChoiceUnavailable.class)
    public ProblemDetail routeChoiceUnavailable(RouteChoiceUnavailable error) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, error.getMessage());
    }

    @ExceptionHandler(ProviderUnavailable.class)
    public ProblemDetail unavailable(ProviderUnavailable error) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_GATEWAY, error.getMessage());
    }

    public record PlanInput(
            @NotBlank @Size(max = 160) String origin,
            @NotBlank @Size(max = 160) String destination,
            @NotNull OffsetDateTime departureAt,
            @Size(max = 10) List<@NotNull @Valid StopInput> stops,
            @Pattern(regexp = "[0-9a-f]{64}") String routeId) {}

    public record StopInput(
            @NotBlank @Size(max = 160) String location,
            @NotNull @Min(0) @Max(1440) Integer minutes) {}

    public record CompareInput(
            @NotNull @Valid PlanInput trip,
            @NotNull @Size(min = 1, max = 12) List<@NotNull OffsetDateTime> alternatives) {}
}
