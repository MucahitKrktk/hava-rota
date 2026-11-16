package tr.rotahava.application;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Forecast.Condition;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.TripRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TripRemindersTest {
    @TempDir Path directory;
    private final AtomicReference<Forecast> weather = new AtomicReference<>(Forecast.UNAVAILABLE);
    private final ObjectMapper mapper = new ObjectMapper();
    private final TripPlanner planner = new TripPlanner(request -> new Route(List.of(
            new Route.Point(new Route.Coordinate(40, 31), new Route.Province("TR-14", "Bolu"), Duration.ZERO, null),
            new Route.Point(new Route.Coordinate(41, 31), new Route.Province("TR-81", "Düzce"), Duration.ofHours(1), null)
    ), false), queries -> queries.stream().collect(Collectors.toMap(query -> query, query -> weather.get())));

    @Test
    void persistsChangedForecastAndHonorsCancellationAfterRestart() throws Exception {
        var first = reminders();
        var reminder = first.create(tripAfter(Duration.ofMinutes(20)), 30,
                Map.of("TR-14", Condition.CLOUDY, "TR-81", Condition.SNOW));
        assertEquals(TripReminders.State.PENDING, reminder.state());

        weather.set(new Forecast(Condition.SNOW, -2.0, 80));
        var restarted = reminders();
        restarted.checkDue();
        var checked = reminders().get(reminder.id());
        assertEquals(TripReminders.State.CHANGED, checked.state());
        assertEquals(List.of(new TripReminders.Change("Bolu", Condition.CLOUDY, Condition.SNOW)), checked.changes());

        assertTrue(restarted.cancel(reminder.id()));
        assertNull(reminders().get(reminder.id()));
    }

    @Test
    void retriesMissingWeatherAndDoesNotFlagRoutineCloudChanges() throws Exception {
        var service = reminders();
        var missing = service.create(tripAfter(Duration.ofMinutes(20)), 30, Map.of("TR-14", Condition.CLEAR));
        service.checkDue();
        var waiting = service.get(missing.id());
        assertEquals(TripReminders.State.PENDING, waiting.state());
        assertTrue(waiting.nextCheckAt().isAfter(missing.nextCheckAt()));

        weather.set(new Forecast(Condition.CLOUDY, 8.0, 15));
        var clear = service.create(tripAfter(Duration.ofMinutes(20)), 30,
                Map.of("TR-14", Condition.CLEAR, "TR-81", Condition.CLOUDY));
        service.checkDue();
        assertEquals(TripReminders.State.UNCHANGED, service.get(clear.id()).state());
        assertThrows(IllegalArgumentException.class,
                () -> service.create(tripAfter(Duration.ofMinutes(-5)), 30, Map.of()));
    }

    private final List<String> sent = new ArrayList<>();
    private final ReminderNotifier notifier = new ReminderNotifier() {
        @Override
        public String publicKey() {
            return "key";
        }

        @Override
        public void validate(PushSubscription subscription) {
            if (!subscription.endpoint().startsWith("https://fcm.googleapis.com/")) throw new IllegalArgumentException();
        }

        @Override
        public boolean send(PushSubscription subscription, String title, String body) {
            sent.add(title + " | " + body);
            return true;
        }
    };

    @Test
    void pushesTheFinishedCheckToTheSubscribedDevice() throws Exception {
        var service = reminders();
        var push = new PushSubscription("https://fcm.googleapis.com/fcm/send/abc", new PushSubscription.Keys("k", "a"));
        var reminder = service.create(new TripRequest("Konumum (39.92, 32.85)", "Düzce", Instant.now().plus(Duration.ofMinutes(20)),
                List.of()), 30, Map.of("TR-14", Condition.CLEAR, "TR-81", Condition.CLEAR), push);
        weather.set(new Forecast(Condition.FOG, 3.0, 0));
        reminders().checkDue();
        assertEquals(TripReminders.State.CHANGED, reminders().get(reminder.id()).state());
        assertEquals(List.of("Konumum → Düzce | Hava değişti: Bolu Açık → Sis, Düzce Açık → Sis."), sent);
        assertThrows(IllegalArgumentException.class, () -> service.create(tripAfter(Duration.ofMinutes(20)), 30, Map.of(),
                new PushSubscription("https://evil.example/", new PushSubscription.Keys("k", "a"))));
    }

    private TripReminders reminders() throws Exception {
        return new TripReminders(planner, mapper, notifier, directory.resolve("reminders.json").toString());
    }

    private static TripRequest tripAfter(Duration delay) {
        return new TripRequest("Bolu", "Düzce", Instant.now().plus(delay), List.of());
    }
}
