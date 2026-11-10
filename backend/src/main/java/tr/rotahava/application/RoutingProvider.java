package tr.rotahava.application;

import java.util.List;
import tr.rotahava.domain.Route;
import tr.rotahava.domain.TripRequest;

public interface RoutingProvider {
    Route calculate(TripRequest request);

    default List<Route> alternatives(TripRequest request) {
        return List.of(calculate(request));
    }

    default List<String> suggestPlaces(String query) {
        return List.of();
    }

    final class Busy extends RuntimeException {
        public Busy(String message) {
            super(message);
        }
    }

    final class UnsupportedRoute extends RuntimeException {
        public UnsupportedRoute(String message) {
            super(message);
        }
    }

    final class RouteChoiceUnavailable extends RuntimeException {
        public RouteChoiceUnavailable() {
            super("Seçtiğin yol artık bulunamıyor. Yeni bir yol hesapla.");
        }
    }
}
