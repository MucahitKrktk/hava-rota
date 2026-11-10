package tr.rotahava.infrastructure.live;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.application.ProviderUnavailable;

final class LiveHttp {
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final ObjectMapper mapper;

    LiveHttp(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    JsonNode get(URI uri, String service) {
        return get(uri, service, false);
    }

    JsonNode get(URI uri, String service, boolean readBadRequest) {
        String message = service + " şu anda yanıt veremiyor. Tekrar dene.";
        try {
            var request = HttpRequest.newBuilder(uri)
                    .header("Accept", "application/json")
                    .header("User-Agent", "RotaHava/0.1 (local trip planner)")
                    .timeout(Duration.ofSeconds(8))
                    .GET()
                    .build();
            var response = client.send(request, HttpResponse.BodyHandlers.ofByteArray());
            int status = response.statusCode();
            if ((status < 200 || status >= 300) && !(readBadRequest && status == 400)) {
                throw new ProviderUnavailable(message);
            }
            JsonNode body = mapper.readTree(response.body());
            if (body == null || (!body.isObject() && !body.isArray())) throw new ProviderUnavailable(message);
            return body;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new ProviderUnavailable(message, error);
        } catch (IOException | tools.jackson.core.JacksonException error) {
            throw new ProviderUnavailable(message, error);
        }
    }
}
