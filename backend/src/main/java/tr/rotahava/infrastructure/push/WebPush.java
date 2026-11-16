package tr.rotahava.infrastructure.push;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;
import tr.rotahava.application.PushSubscription;
import tr.rotahava.application.ReminderNotifier;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.math.BigInteger;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Locale;

/**
 * Web Push sender (RFC 8030) with VAPID authentication (RFC 8292) and aes128gcm payload
 * encryption (RFC 8291), built on the JDK alone. The VAPID key pair is created on first start
 * and kept on disk so existing browser subscriptions stay valid across restarts.
 */
@Component
public class WebPush implements ReminderNotifier {
    private static final Logger LOG = LoggerFactory.getLogger(WebPush.class);
    private static final Base64.Encoder URL = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder URL_DECODER = Base64.getUrlDecoder();
    private static final int RECORD_SIZE = 4096;
    // Only the browsers' own push services: the server never posts to an address a client invents.
    private static final List<String> PUSH_HOSTS = List.of(
            "fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com");
    private static final ECParameterSpec P256 = p256();

    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private final SecureRandom random = new SecureRandom();
    private final ECPrivateKey vapidPrivate;
    private final byte[] vapidPublic;
    private final String contact;

    public WebPush(ObjectMapper mapper,
            @Value("${rotahava.vapid-file:./data/vapid.json}") String file,
            @Value("${rotahava.push-contact:mailto:bildirim@rotahava.invalid}") String contact) throws IOException {
        this.contact = contact;
        Path path = Path.of(file).toAbsolutePath();
        KeyPair keys;
        if (Files.exists(path)) {
            var stored = mapper.readTree(path.toFile());
            keys = keyPair(URL_DECODER.decode(stored.path("privateKey").asText()),
                    URL_DECODER.decode(stored.path("publicKey").asText()));
        } else {
            keys = generate();
            ObjectNode node = mapper.createObjectNode();
            node.put("publicKey", URL.encodeToString(raw((ECPublicKey) keys.getPublic())));
            node.put("privateKey", URL.encodeToString(scalar((ECPrivateKey) keys.getPrivate())));
            Files.createDirectories(path.getParent());
            Path temporary = Files.createTempFile(path.getParent(), "vapid-", ".json");
            try {
                mapper.writeValue(temporary.toFile(), node);
                Files.move(temporary, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temporary);
            }
        }
        this.vapidPrivate = (ECPrivateKey) keys.getPrivate();
        this.vapidPublic = raw((ECPublicKey) keys.getPublic());
    }

    @Override
    public String publicKey() {
        return URL.encodeToString(vapidPublic);
    }

    @Override
    public void validate(PushSubscription subscription) {
        URI endpoint;
        try {
            endpoint = URI.create(subscription.endpoint());
        } catch (IllegalArgumentException error) {
            throw invalid();
        }
        String host = endpoint.getHost() == null ? "" : endpoint.getHost().toLowerCase(Locale.ROOT);
        boolean known = PUSH_HOSTS.stream().anyMatch(allowed -> host.equals(allowed) || host.endsWith("." + allowed));
        if (!"https".equals(endpoint.getScheme()) || endpoint.getUserInfo() != null || endpoint.getPort() != -1 || !known) {
            throw invalid();
        }
        try {
            byte[] key = URL_DECODER.decode(subscription.keys().p256dh());
            byte[] auth = URL_DECODER.decode(subscription.keys().auth());
            if (key.length != 65 || key[0] != 4 || auth.length != 16) throw invalid();
            publicKey(key);
        } catch (IllegalArgumentException | GeneralSecurityException error) {
            throw invalid();
        }
    }

    @Override
    public boolean send(PushSubscription subscription, String title, String body) {
        try {
            validate(subscription);
            byte[] payload = ("{\"title\":" + json(title) + ",\"body\":" + json(body) + "}").getBytes(StandardCharsets.UTF_8);
            byte[] salt = new byte[16];
            random.nextBytes(salt);
            byte[] message = encrypt(payload, URL_DECODER.decode(subscription.keys().p256dh()),
                    URL_DECODER.decode(subscription.keys().auth()), generate(), salt);
            URI endpoint = URI.create(subscription.endpoint());
            var request = HttpRequest.newBuilder(endpoint)
                    .timeout(Duration.ofSeconds(10))
                    .header("TTL", "86400")
                    .header("Urgency", "high")
                    .header("Content-Type", "application/octet-stream")
                    .header("Content-Encoding", "aes128gcm")
                    .header("Authorization", "vapid t=" + jwt(endpoint.getScheme() + "://" + endpoint.getHost())
                            + ", k=" + publicKey())
                    .POST(HttpRequest.BodyPublishers.ofByteArray(message))
                    .build();
            int status = client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status == 404 || status == 410) return false;
            if (status < 200 || status >= 300) LOG.warn("Push service answered {}", status);
            return true;
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            return true;
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            LOG.warn("Could not send a push notification", error);
            return true;
        }
    }

    /** RFC 8291 section 3.4: one aes128gcm record keyed from ECDH and the subscription's auth secret. */
    static byte[] encrypt(byte[] payload, byte[] uaPublic, byte[] authSecret, KeyPair ephemeral, byte[] salt)
            throws GeneralSecurityException {
        byte[] asPublic = raw((ECPublicKey) ephemeral.getPublic());
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(ephemeral.getPrivate());
        agreement.doPhase(publicKey(uaPublic), true);
        byte[] ecdhSecret = agreement.generateSecret();

        byte[] prkKey = hmac(authSecret, ecdhSecret);
        byte[] keyInfo = concat("WebPush: info\0".getBytes(StandardCharsets.US_ASCII), uaPublic, asPublic, new byte[]{1});
        byte[] ikm = hmac(prkKey, keyInfo);
        byte[] prk = hmac(salt, ikm);
        byte[] cek = Arrays.copyOf(hmac(prk, "Content-Encoding: aes128gcm\0\1".getBytes(StandardCharsets.US_ASCII)), 16);
        byte[] nonce = Arrays.copyOf(hmac(prk, "Content-Encoding: nonce\0\1".getBytes(StandardCharsets.US_ASCII)), 12);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(cek, "AES"), new GCMParameterSpec(128, nonce));
        byte[] ciphertext = cipher.doFinal(concat(payload, new byte[]{2}));

        ByteBuffer header = ByteBuffer.allocate(16 + 4 + 1 + asPublic.length);
        header.put(salt).putInt(RECORD_SIZE).put((byte) asPublic.length).put(asPublic);
        return concat(header.array(), ciphertext);
    }

    private String jwt(String audience) throws GeneralSecurityException {
        String header = URL.encodeToString("{\"typ\":\"JWT\",\"alg\":\"ES256\"}".getBytes(StandardCharsets.UTF_8));
        long expires = Instant.now().plus(Duration.ofHours(12)).getEpochSecond();
        String claims = URL.encodeToString(("{\"aud\":" + json(audience) + ",\"exp\":" + expires + ",\"sub\":"
                + json(contact) + "}").getBytes(StandardCharsets.UTF_8));
        Signature signer = Signature.getInstance("SHA256withECDSAinP1363Format");
        signer.initSign(vapidPrivate);
        signer.update((header + "." + claims).getBytes(StandardCharsets.US_ASCII));
        return header + "." + claims + "." + URL.encodeToString(signer.sign());
    }

    static KeyPair keyPair(byte[] privateScalar, byte[] publicPoint) throws IOException {
        try {
            var factory = KeyFactory.getInstance("EC");
            var privateKey = factory.generatePrivate(new ECPrivateKeySpec(new BigInteger(1, privateScalar), P256));
            return new KeyPair(publicKey(publicPoint), privateKey);
        } catch (GeneralSecurityException | IllegalArgumentException error) {
            throw new IOException("Stored VAPID key is invalid", error);
        }
    }

    private static KeyPair generate() {
        try {
            var generator = KeyPairGenerator.getInstance("EC");
            generator.initialize(new ECGenParameterSpec("secp256r1"));
            return generator.generateKeyPair();
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }

    private static ECPublicKey publicKey(byte[] point) throws GeneralSecurityException {
        if (point.length != 65 || point[0] != 4) throw new GeneralSecurityException("Not an uncompressed P-256 point");
        var x = new BigInteger(1, Arrays.copyOfRange(point, 1, 33));
        var y = new BigInteger(1, Arrays.copyOfRange(point, 33, 65));
        return (ECPublicKey) KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(x, y), P256));
    }

    static byte[] raw(ECPublicKey key) {
        return concat(new byte[]{4}, fixed(key.getW().getAffineX()), fixed(key.getW().getAffineY()));
    }

    private static byte[] scalar(ECPrivateKey key) {
        return fixed(key.getS());
    }

    private static byte[] fixed(BigInteger value) {
        byte[] bytes = value.toByteArray();
        byte[] out = new byte[32];
        int length = Math.min(bytes.length, 32);
        System.arraycopy(bytes, bytes.length - length, out, 32 - length, length);
        return out;
    }

    private static byte[] hmac(byte[] key, byte[] data) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(data);
    }

    private static byte[] concat(byte[]... parts) {
        int length = 0;
        for (byte[] part : parts) length += part.length;
        ByteBuffer buffer = ByteBuffer.allocate(length);
        for (byte[] part : parts) buffer.put(part);
        return buffer.array();
    }

    private static String json(String text) {
        var out = new StringBuilder("\"");
        for (char c : text.toCharArray()) {
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                default -> {
                    if (c < 0x20) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
                }
            }
        }
        return out.append('"').toString();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Bildirim aboneliği geçersiz. Bildirim iznini yeniden ver.");
    }

    private static ECParameterSpec p256() {
        try {
            var parameters = AlgorithmParameters.getInstance("EC");
            parameters.init(new ECGenParameterSpec("secp256r1"));
            return parameters.getParameterSpec(ECParameterSpec.class);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException(error);
        }
    }
}
