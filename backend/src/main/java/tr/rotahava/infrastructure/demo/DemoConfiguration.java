package tr.rotahava.infrastructure.demo;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import tr.rotahava.application.RoutingProvider;
import tr.rotahava.application.TripPlanner;
import tr.rotahava.application.WeatherProvider;

@Configuration(proxyBeanMethods = false)
@Profile("demo")
public class DemoConfiguration {
    @Bean
    RoutingProvider routingProvider() {
        return new DemoRoutingProvider();
    }

    @Bean
    WeatherProvider weatherProvider() {
        return new DemoWeatherProvider();
    }

    @Bean
    TripPlanner tripPlanner(RoutingProvider routing, WeatherProvider weather) {
        return new TripPlanner(routing, weather);
    }
}
