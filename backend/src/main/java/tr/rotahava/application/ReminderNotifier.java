package tr.rotahava.application;

/** Delivers a reminder result to a device even when the app is closed. */
public interface ReminderNotifier {
    /** The public key browsers need to subscribe, or {@code null} when push is unavailable. */
    String publicKey();

    /** Rejects a subscription this notifier would refuse to deliver to. */
    void validate(PushSubscription subscription);

    /** Sends one notification; returns {@code false} when the subscription has expired and should be dropped. */
    boolean send(PushSubscription subscription, String title, String body);

    ReminderNotifier NONE = new ReminderNotifier() {
        @Override
        public String publicKey() {
            return null;
        }

        @Override
        public void validate(PushSubscription subscription) {
            throw new IllegalArgumentException("Bu sunucuda cihaz bildirimi kapalı.");
        }

        @Override
        public boolean send(PushSubscription subscription, String title, String body) {
            return true;
        }
    };
}
