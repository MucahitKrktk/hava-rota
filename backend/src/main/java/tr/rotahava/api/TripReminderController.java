package tr.rotahava.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import tr.rotahava.application.PushSubscription;
import tr.rotahava.application.ReminderNotifier;
import tr.rotahava.application.TripReminders;
import tr.rotahava.application.TripReminders.View;
import tr.rotahava.domain.Forecast.Condition;

@RestController
@RequestMapping("/api/v1/trip-reminders")
public class TripReminderController {
    private final TripReminders reminders;
    private final ReminderNotifier notifier;

    public TripReminderController(TripReminders reminders, ReminderNotifier notifier) {
        this.reminders = reminders;
        this.notifier = notifier;
    }

    /** The VAPID public key a browser needs for {@code PushManager.subscribe()}. */
    @GetMapping("/push-key")
    public ResponseEntity<Map<String, String>> pushKey() {
        String key = notifier.publicKey();
        if (key == null) return ResponseEntity.notFound().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noCache()).body(Map.of("publicKey", key));
    }

    @PostMapping
    public ResponseEntity<View> create(@Valid @RequestBody ReminderInput input) throws IOException {
        try {
            return ResponseEntity.status(HttpStatus.CREATED).cacheControl(CacheControl.noStore())
                    .body(reminders.create(TripPlanController.toTrip(input.trip()), input.leadMinutes(), input.baseline(),
                            input.push()));
        } catch (IllegalArgumentException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, error.getMessage());
        } catch (IllegalStateException error) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, error.getMessage());
        }
    }

    @GetMapping("/{id}")
    public ResponseEntity<View> get(@PathVariable UUID id) {
        View reminder = reminders.get(id);
        if (reminder == null) return ResponseEntity.notFound().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(reminder);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> cancel(@PathVariable UUID id) throws IOException {
        return reminders.cancel(id) ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    public record ReminderInput(
            @NotNull @Valid TripPlanController.PlanInput trip,
            @NotNull @Min(5) @Max(1440) Integer leadMinutes,
            @NotNull @Size(max = 81) Map<@Pattern(regexp = "TR-[0-9]{2}") String, @NotNull Condition> baseline,
            @Valid PushSubscription push) {}
}
