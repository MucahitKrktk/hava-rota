package tr.rotahava.infrastructure.demo;

import java.time.ZoneId;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import tr.rotahava.application.WeatherProvider;
import tr.rotahava.domain.Forecast;
import tr.rotahava.domain.Forecast.Condition;

final class DemoWeatherProvider implements WeatherProvider {
    private static final ZoneId TURKEY_TIME = ZoneId.of("Europe/Istanbul");

    @Override
    public Map<Query, Forecast> forecast(Set<Query> queries) {
        Map<Query, Forecast> result = new HashMap<>();
        for (Query query : queries) {
            int hour = query.at().atZone(TURKEY_TIME).getHour();
            double longitude = query.coordinate().longitude();
            result.put(query, sample(hour, longitude));
        }
        return result;
    }

    private static Forecast sample(int hour, double longitude) {
        if (longitude >= 31.3 && longitude <= 31.7 && hour >= 11 && hour < 14) {
            return new Forecast(Condition.SNOW, -1.0, 80);
        }
        if (longitude < 31.3 && hour >= 12 && hour < 15) {
            return new Forecast(Condition.RAIN, 8.0, 65);
        }
        return hour < 10
                ? new Forecast(Condition.CLEAR, 7.0, 5)
                : new Forecast(Condition.CLOUDY, 10.0, 15);
    }
}
