package tr.rotahava.infrastructure.push;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.ObjectMapper;
import tr.rotahava.application.PushSubscription;

class WebPushTest {
    private static final Base64.Decoder URL = Base64.getUrlDecoder();

    @TempDir Path directory;

    /** The worked example from RFC 8291 section 5 and appendix A. */
    @Test
    void encryptsTheRfc8291ExampleByteForByte() throws Exception {
        var serverKeys = WebPush.keyPair(
                URL.decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
                URL.decode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"));
        byte[] message = WebPush.encrypt(
                "When I grow up, I want to be a watermelon".getBytes(StandardCharsets.UTF_8),
                URL.decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
                URL.decode("BTBZMqHH6r4Tts7J_aSIgg"),
                serverKeys,
                URL.decode("DGv6ra1nlYgDCS1FRnbzlw"));
        byte[] header = URL.decode("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml"
                + "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
        byte[] ciphertext = URL.decode("8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ");
        byte[] expected = new byte[header.length + ciphertext.length];
        System.arraycopy(header, 0, expected, 0, header.length);
        System.arraycopy(ciphertext, 0, expected, header.length, ciphertext.length);
        assertEquals(86, header.length);
        assertArrayEquals(expected, message);
    }

    @Test
    void keepsItsKeyAcrossRestartsAndOnlyAcceptsBrowserPushServices() throws Exception {
        String file = directory.resolve("vapid.json").toString();
        var first = new WebPush(new ObjectMapper(), file, "mailto:test@example.invalid");
        var restarted = new WebPush(new ObjectMapper(), file, "mailto:test@example.invalid");
        assertEquals(first.publicKey(), restarted.publicKey());
        assertEquals(65, URL.decode(first.publicKey()).length);

        var keys = new PushSubscription.Keys(
                "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
                "BTBZMqHH6r4Tts7J_aSIgg");
        assertDoesNotThrow(() -> first.validate(new PushSubscription("https://fcm.googleapis.com/fcm/send/abc", keys)));
        assertDoesNotThrow(() -> first.validate(new PushSubscription("https://web.push.apple.com/QAbc", keys)));
        for (String endpoint : new String[]{
                "http://fcm.googleapis.com/fcm/send/abc",
                "https://evil.example/fcm.googleapis.com",
                "https://fcm.googleapis.com.evil.example/x",
                "https://127.0.0.1/push",
                "https://user@fcm.googleapis.com/x",
                "https://fcm.googleapis.com:8443/x"}) {
            assertThrows(IllegalArgumentException.class, () -> first.validate(new PushSubscription(endpoint, keys)), endpoint);
        }
        assertThrows(IllegalArgumentException.class, () -> first.validate(new PushSubscription(
                "https://fcm.googleapis.com/fcm/send/abc", new PushSubscription.Keys("AAAA", "BTBZMqHH6r4Tts7J_aSIgg"))));
    }
}
