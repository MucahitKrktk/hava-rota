package tr.rotahava.application;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.domain.Forecast.Condition;
import tr.rotahava.domain.TripRequest;

@Service
@EnableScheduling
public class TripReminders {
    private static final Logger LOG = LoggerFactory.getLogger(TripReminders.class);
    private final TripPlanner planner;
    private final ObjectMapper mapper;
    private final Path file;
    private final Map<UUID, Reminder> reminders = new LinkedHashMap<>();

    public TripReminders(TripPlanner planner, ObjectMapper mapper,
            @Value("${rotahava.reminders-file:./data/reminders.json}") String file) throws IOException {
        this.planner = planner;
        this.mapper = mapper;
        this.file = Path.of(file).toAbsolutePath();
        if (Files.exists(this.file)) {
            Reminder[] stored = mapper.readValue(this.file.toFile(), Reminder[].class);
            for (Reminder reminder : stored) reminders.put(reminder.id(), reminder);
        }
    }

    public synchronized View create(TripRequest trip, int leadMinutes, Map<String, Condition> baseline) throws IOException {
        Instant now = Instant.now();
        if (!trip.departureAt().isAfter(now) || trip.departureAt().isAfter(now.plus(Duration.ofDays(30)))) {
            throw new IllegalArgumentException("Önümüzdeki 30 gün içinde bir çıkış saati seç.");
        }
        if (reminders.size() >= 100) throw new IllegalStateException("Hatırlatma sınırına ulaşıldı.");
        Instant at = trip.departureAt().minus(Duration.ofMinutes(leadMinutes));
        var reminder = new Reminder(UUID.randomUUID(), trip, Map.copyOf(baseline),
                at.isBefore(now) ? now : at, State.PENDING, List.of());
        put(reminder);
        return view(reminder);
    }

    public synchronized View get(UUID id) {
        Reminder reminder = reminders.get(id);
        return reminder == null ? null : view(reminder);
    }

    public synchronized boolean cancel(UUID id) throws IOException {
        if (!reminders.containsKey(id)) return false;
        var updated = new LinkedHashMap<>(reminders);
        updated.remove(id);
        save(updated);
        return true;
    }

    @Scheduled(fixedDelayString = "${rotahava.reminders-poll-ms:15000}")
    public void checkDue() {
        try {
            for (Reminder reminder : due(Instant.now())) {
                check(reminder);
            }
        } catch (IOException error) {
            LOG.error("Could not persist trip reminders", error);
        }
    }

    private synchronized List<Reminder> due(Instant now) throws IOException {
        var updated = new LinkedHashMap<>(reminders);
        if (updated.values().removeIf(item -> item.trip().departureAt().plus(Duration.ofDays(2)).isBefore(now))) {
            save(updated);
        }
        return reminders.values().stream()
                .filter(item -> item.state() == State.PENDING && !item.nextCheckAt().isAfter(now))
                .sorted(Comparator.comparing(Reminder::nextCheckAt)).limit(5).toList();
    }

    private void check(Reminder reminder) throws IOException {
        Instant now = Instant.now();
        State state = State.UNAVAILABLE;
        List<Change> changes = List.of();
        if (reminder.trip().departureAt().isAfter(now)) {
            try {
                TripPlan forecast = planner.plan(reminder.trip());
                var latest = new LinkedHashMap<String, TripPlan.ProvinceVisit>();
                for (var visit : forecast.provinces()) {
                    String code = visit.province().code();
                    if (!code.equals("OUTSIDE")) {
                        latest.merge(code, visit, (first, second) ->
                                condition(second).displayPriority() > condition(first).displayPriority() ? second : first);
                    }
                }
                changes = changes(reminder.baseline(), latest);
                boolean complete = !latest.isEmpty() && latest.values().stream()
                        .allMatch(visit -> condition(visit) != Condition.UNAVAILABLE);
                if (!changes.isEmpty()) state = State.CHANGED;
                else if (complete) state = State.UNCHANGED;
            } catch (ProviderUnavailable | RoutingProvider.Busy | RoutingProvider.UnsupportedRoute
                    | RoutingProvider.RouteChoiceUnavailable error) {
                LOG.debug("Could not check a trip reminder", error);
            }
        }
        Instant retry = Instant.now().plus(Duration.ofMinutes(2));
        if (state == State.UNAVAILABLE && retry.isBefore(reminder.trip().departureAt())) state = State.PENDING;
        synchronized (this) {
            if (reminders.get(reminder.id()) == reminder) {
                put(new Reminder(reminder.id(), reminder.trip(), reminder.baseline(), retry, state, changes));
            }
        }
    }

    private static List<Change> changes(Map<String, Condition> baseline, Map<String, TripPlan.ProvinceVisit> latest) {
        List<Change> changes = new ArrayList<>();
        latest.forEach((code, visit) -> {
            Condition before = baseline.getOrDefault(code, Condition.UNAVAILABLE);
            Condition after = condition(visit);
            if (after != Condition.UNAVAILABLE && before != after
                    && (after.displayPriority() >= Condition.FOG.displayPriority()
                        || (before.displayPriority() >= Condition.FOG.displayPriority()))) {
                changes.add(new Change(visit.province().name(), before, after));
            }
        });
        return List.copyOf(changes);
    }

    private static Condition condition(TripPlan.ProvinceVisit visit) {
        return visit.highlight().forecast().condition();
    }

    private void put(Reminder reminder) throws IOException {
        var updated = new LinkedHashMap<>(reminders);
        updated.put(reminder.id(), reminder);
        save(updated);
    }

    private void save(Map<UUID, Reminder> updated) throws IOException {
        Files.createDirectories(file.getParent());
        Path temporary = Files.createTempFile(file.getParent(), "reminders-", ".json");
        try {
            mapper.writeValue(temporary.toFile(), updated.values());
            Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            reminders.clear();
            reminders.putAll(updated);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    private static View view(Reminder reminder) {
        return new View(reminder.id(), reminder.nextCheckAt(), reminder.state(), reminder.changes());
    }

    public enum State { PENDING, CHANGED, UNCHANGED, UNAVAILABLE }

    private record Reminder(UUID id, TripRequest trip, Map<String, Condition> baseline,
            Instant nextCheckAt, State state, List<Change> changes) {}

    public record View(UUID id, Instant nextCheckAt, State state, List<Change> changes) {}

    public record Change(String province, Condition before, Condition after) {}
}
