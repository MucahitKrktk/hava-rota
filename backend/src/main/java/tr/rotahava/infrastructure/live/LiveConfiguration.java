package tr.rotahava.infrastructure.live;

import java.io.IOException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.application.RoutingProvider;
import tr.rotahava.application.TripPlanner;
import tr.rotahava.application.WeatherProvider;

@Configuration(proxyBeanMethods = false)
@Profile("!demo")
class LiveConfiguration {
    @Bean
    LiveHttp liveHttp(ObjectMapper mapper) {
        return new LiveHttp(mapper);
    }

    @Bean
    RoutingProvider routingProvider(LiveHttp http, ObjectMapper mapper,
            @Value("${rotahava.geocoding-url:https://geocoding-api.open-meteo.com/v1/search}") String geocodingUrl,
            @Value("${rotahava.routing-url:https://routing.openstreetmap.de/routed-car/route/v1/driving/}") String routingUrl) throws IOException {
        return new OsrmRoutingProvider(http, new RouteSampler(new ProvinceIndex(mapper)), geocodingUrl, routingUrl);
    }

    @Bean
    WeatherProvider weatherProvider(LiveHttp http,
            @Value("${rotahava.forecast-url:https://api.open-meteo.com/v1/forecast}") String forecastUrl) {
        return new OpenMeteoWeatherProvider(http, forecastUrl);
    }

    @Bean
    TripPlanner tripPlanner(RoutingProvider routing, WeatherProvider weather) {
        return new TripPlanner(routing, weather);
    }
}
